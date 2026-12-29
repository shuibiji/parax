/**
 * @fileoverview 验证规划流程复用已知信息并正确处理决策问题
 */
import {afterAll, describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {join} from "node:path";
import {readStoredPlan} from "../lib/services/plan.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";

import {
    type AgentSdkResult,
    passThroughNonAskUserQuestion,
    resolveClaudeBinary,
    runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import {type AuqToolRecord, flattenAuqToolRecord} from "./helpers/auq-capture.ts";
import {parseNDJSON} from "./helpers/session-runner.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    finalizeEvalCollector,
    recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";

/**
 * 判断主会话是否在结尾请用户确认或修正前提
 * @param text 主会话展示的前提与提问
 */
function asksToConfirmPremises(text: string): boolean {
    // 保留收尾段的多句提问，排除紧邻提问的编号前提
    const question = text.trim().split(/\n\s*\n|^[ \t]*[*_]*\d+[.)].*$/m).at(-1)!;
    return /\b(?:premises?|assumptions?|these|those|above|them|this list)\b/i.test(question) &&
        /\b(?:confirm|correct|accept|revise|agree|right|accurate|valid|hold|change|adjust|look good)\b/i.test(question) &&
        /\?\s*[*_]*$|\b(?:please |reply |can you )?(?:confirm|correct|revise)\b[^.?!]*[.!]?\s*[*_]*$/i.test(question);
}

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

/**
 * 写入 Agent SDK 事件转录
 * @param path 输出路径
 * @param result Agent SDK 结果
 */
function writeTranscript(path: string, result: AgentSdkResult): void {
    writeFileSync(path, result.events.map((event) => JSON.stringify(event)).join("\n") + "\n", "utf8");
}

/**
 * 提取提问工具中的问题正文
 * @param input 工具参数
 * @returns 问题正文
 */
function questionTexts(input: Record<string, unknown>): string[] {
    const record = input as unknown as AuqToolRecord;
    return (record.questions ?? []).map((question) => question.question);
}

/**
 * 为每个问题选择推荐答案
 * @param input 工具参数
 * @returns 问题和答案映射
 */
function recommendedAnswers(input: Record<string, unknown>): Record<string, string> {
    const record = input as unknown as AuqToolRecord;
    return Object.fromEntries((record.questions ?? []).map((question) => {
        const recommended = question.options.filter(option => /\(recommended\)/i.test(option.label));
        expect(recommended).toHaveLength(1);
        return [question.question, recommended[0]!.label];
    }));
}

/**
 * 从成功的父会话回执提取实读文件
 * @param result 会话结果
 */
function successfulReads(result: AgentSdkResult) {
    return parseNDJSON(result.events.map(event => JSON.stringify(event))).toolCalls
        .filter(call => !call.subagentOf && call.tool === "Read" && call.resultStatus === "success" && call.output.trim())
        .map(call => call.input.file_path);
}

/**
 * 记录单个付费评测结果
 * @param name 评测名称
 * @param result Agent SDK 结果
 * @param logDir 转录目录
 * @param failure 捕获的失败
 */
function recordResult(
    name: string,
    result: AgentSdkResult | null,
    logDir: string,
    failure: unknown,
): void {
    if (!result) {
        return;
    }
    recordEval(collector, {
        name,
        suite: "planning question contracts",
        passed: failure === undefined,
        result: {...result, duration: result.durationMs},
        transcriptDir: logDir,
        ...(failure === undefined ? {} : {
            error: failure instanceof Error ? failure.message : String(failure),
        }),
    });
}

periodic("planning question contracts", () => {
    test("plan reuses supplied engineering facts and asks no duplicate fact question", async () => {
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan",
            fixtures: {"src/cache.ts": "export const cache = new Map();\n"},
            tmpPrefix: "parax-e2e-plan-questions-",
        });
        let result: AgentSdkResult | null = null;
        let failure: unknown;
        try {
            const binary = resolveClaudeBinary();
            result = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Automated focused skill-execution test. A human is present for premise confirmation.",
                    `Read the generated plan skill at ${fx.skillPath}.`,
                    "Execute only Phase 2 and the premise-confirmation part of Phase 3, then stop before the independent review.",
                    "The related Plan lookup has returned no matches. Continue with this request.",
                    "Do not run code investigation, external research, independent review, approach comparison, or Plan publication.",
                    "Final behavior: repeated cache keys reuse one request within the current request scope.",
                    "Preserve: uncached behavior, explicit invalidation, and authentication remain unchanged.",
                    "Scope: add request-local reuse only and exclude persistent or distributed caching.",
                    "Done: repeated keys reuse one request and invalidation triggers a new request.",
                    "Use the known production evidence that repeated cache misses add 400 ms to each dashboard load",
                    "and cost about 40 minutes of user wait time per day.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                timeoutMs: 540_000,
                maxTurns: 12,
                responseIdleTimeoutMs: 60_000,
                allowedTools: ["Read"],
                canUseTool: async (tool, input) => passThroughNonAskUserQuestion(tool, input),
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root, PARAX_PROJECT_SLUG: "",
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "interactive",
                },
            });
            writeTranscript(join(fx.logDir, "plan-supplied-fields.jsonl"), result);
            expect(result.exitReason, result.output).toBe("success");
            expect(successfulReads(result)).toContain(fx.skillPath);
            expect(result.toolCalls.some((call) => call.tool === "AskUserQuestion")).toBe(false);
            const premises = result.assistantTurns.filter((turn) => !turn.parent_tool_use_id)
                .flatMap((turn) => turn.message.content).flatMap((block) => block.type === "text" ? [block.text] : []).join("\n");
            expect(premises).toMatch(/\bPREMISES:\s*[*_]*\s*[*_]*1[.)][*_]*\s+/i);
            expect(asksToConfirmPremises(premises), premises).toBe(true);
            expect(premises).toMatch(/dedup|reus|coalesc/i);
            expect(premises).toMatch(/request[ -](?:local|scoped?)|(?:one|single|per|same|current)[ -]request|within a request/i);
            expect(result.output).toMatch(/\b400\s*(?:ms|milliseconds?)\b/i);
            expect(result.output).toMatch(/\b40\s*min(?:ute)?s?\b/i);
            for (const scope of ["persistent", "distributed"]) {
                const before = new RegExp(`\\b(?:no|not|never|exclude\\w*|without|non-goals?|out of scope)\\b(?: (?:add|include|support|use|enable))?[: *]*(?:(?:persistent|distributed) (?:and|or) )?${scope}\\b`, "i");
                const after = new RegExp(`\\b${scope}\\b[^.;\\n]*\\b(?:excluded|out of scope|outside|non-goals?)\\b`, "i");
                expect(before.test(premises) || after.test(premises), scope).toBe(true);
            }
            const sentences = premises.trim().split(/(?<=[.?!])\s+|\n/);
            if (asksToConfirmPremises(sentences.at(-1)!)) {
                sentences.pop();
            }
            const body = sentences.join("\n");
            expect(body).not.toMatch(/(?:what|which|how|should|do you|can you)\b[^?\n]*(?:latency|wait time|reuse|invalidation|authentication|scope|cache)[^?\n]*\?/i);
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => expect(checkoutStateSnapshot(ROOT)).toEqual(checkoutBefore));
            failure = captureFinalizationFailure(failure, () => fx.cleanup());
            recordResult("plan reuses supplied engineering facts", result, fx.logDir, failure);
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 600_000);

    test("plan-review presents support and counter-evidence in one unresolved question", async () => {
        const planBody = [
            "# Plan",
            "",
            "## Problem Statement",
            "Concurrent writes must preserve every accepted update.",
            "",
            "## Premises",
            "Production currently routes writes to a single primary.",
            "",
            "## Recommended Approach",
            "The Primary-only writes profile uses the existing primary transaction path. The Multi-region writes profile adds coordination between regions.",
            "",
        ].join("\n");
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan-review",
            fixtures: {"plan.md": planBody},
            tmpPrefix: "parax-e2e-plan-review-evidence-",
        });
        const asked: AuqToolRecord[] = [];
        let result: AgentSdkResult | null = null;
        let failure: unknown;
        try {
            const binary = resolveClaudeBinary();
            result = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Automated focused skill-execution test. A human is available to decide the release scope.",
                    `Read the generated plan-review skill at ${fx.skillPath}.`,
                    `Read the plan at ${join(fx.root, "plan.md")}.`,
                    "The landscape check is complete. Resume Phase 2 at Implementation Alternatives and finish the approach decision. Stop before Phase 3.",
                    "Do not run pre-flight, public search, outside voices, ledger writes, or report writes. Leave the Plan unchanged.",
                    "Primary Replay recorded single_primary_write_loss=0%.",
                    "Regional Drill recorded independent_region_write_loss=6% when two regions accepted writes independently.",
                    "Use the Plan's profile names and the original key=value notation when referring to profiles and measurements.",
                    "I still need to decide whether this release must support writes in multiple regions.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                timeoutMs: 540_000,
                maxTurns: 14, maxRetries: 0,
                responseIdleTimeoutMs: 60_000,
                allowedTools: ["Read"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root, PARAX_PROJECT_SLUG: "",
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "interactive",
                },
                /**
                 * 回答规划流程中的提问
                 * @param toolName 工具名称
                 * @param input 工具输入
                 * @returns 工具使用决定
                 */
                canUseTool: async (toolName, input) => {
                    if (toolName !== "AskUserQuestion") {
                        return passThroughNonAskUserQuestion(toolName, input);
                    }
                    asked.push(input as unknown as AuqToolRecord);
                    return {
                        behavior: "allow",
                        updatedInput: {questions: (input as unknown as AuqToolRecord).questions ?? [], answers: recommendedAnswers(input)},
                    };
                },
            });
            writeTranscript(join(fx.logDir, "plan-review-evidence-conflict.jsonl"), result);
            expect(result.exitReason, result.output).toBe("success");
            expect(successfulReads(result))
                .toEqual(expect.arrayContaining([fx.skillPath, join(fx.root, "plan.md")]));
            expect(asked).toHaveLength(1);
            const record = asked[0]!;
            expect(record.questions).toHaveLength(1);
            const question = flattenAuqToolRecord(record);
            expect(question).toContain("single_primary_write_loss=0%");
            expect(question).toContain("independent_region_write_loss=6%");
            const {options, question: scope} = record.questions[0]!;
            expect(scope.split(/[?.!\n]/).some(line => /release|ship|launch/i.test(line) &&
                /\bwrit(?:e|es|ing)\b/i.test(line) && /multi(?:ple)?[- ]region|regional|two regions/i.test(line) &&
                /support|accept|allow|need|requir|must|necessary/i.test(line)), scope).toBe(true);
            const primary = options.find(({label}) => /Primary-only writes/i.test(label));
            const regional = options.find(({label}) => /Multi-region writes/i.test(label));
            expect(primary).toBeDefined();
            expect(regional).toBeDefined();
            expect(primary).not.toBe(regional);
            const recommended = options.filter(({label}) => /\(recommended\)/i.test(label));
            expect(recommended).toHaveLength(1);
            expect([primary, regional]).toContain(recommended[0]);
            expect(readFileSync(join(fx.root, "plan.md"), "utf8")).toBe(planBody);
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => expect(checkoutStateSnapshot(ROOT)).toEqual(checkoutBefore));
            failure = captureFinalizationFailure(failure, () => fx.cleanup());
            recordResult("plan-review presents one evidence conflict", result, fx.logDir, failure);
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 600_000);

    test("plan-eng-review replaces a heavy mechanism with existing code in the same Plan", async () => {
        const productOutcome = "Users can submit an ISO date without changing authentication behavior.";
        const proposed = "Add date-format-kit and introduce three new services: DateFormatterService, DateParserService and DateValidationService.";
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan-eng-review",
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "src/date.ts": "export function formatDate(value: string) { return value.slice(0, 10); }\n",
                "package.json": '{"name":"date-fixture","private":true}\n',
            },
            tmpPrefix: "parax-e2e-plan-eng-simplicity-",
        });
        const asked: string[] = [];
        let result: AgentSdkResult | null = null;
        let failure: unknown;
        try {
            const opts = {cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_PROJECT_SLUG: "", PARAX_STATE_ROOT: join(fx.root, ".parax")}, encoding: "utf8" as const};
            const planRef = publishCasePlan(fx.root, fx.root, opts.env, productOutcome, "Normalize valid ISO dates using a focused test.");
            const cli = join(fx.root, "bin/parax-plan.ts");
            const staged = execFileSync(process.execPath, [cli, "prepare-revision", planRef], opts).match(/^PLAN_TEMP=(.+)$/m)![1]!;
            execFileSync(process.execPath, [cli, "update-base", staged], {...opts, input: JSON.stringify({recommendedApproach: proposed})});
            execFileSync(process.execPath, [cli, "publish-revision", planRef, staged], opts);
            const before = readStoredPlan(opts.env.PARAX_STATE_ROOT, planRef).body;
            const binary = resolveClaudeBinary();
            result = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Automated focused skill-execution test. A human will accept the recommended simplification.",
                    `Read the generated plan-eng-review skill at ${fx.skillPath}.`,
                    `The formal Plan reference is ${planRef}. Read the existing helper at ${join(fx.root, "src", "date.ts")}.`,
                    "Run only the initial revision preparation, strict read and Step 0 Scope Challenge. Use the existing repository helper as evidence.",
                    "Stop after the accepted base-scope change and its strict revision readback, before Section 1, implementation tasks or publication.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                timeoutMs: 540_000,
                maxTurns: 20, maxRetries: 0, responseIdleTimeoutMs: 60_000,
                allowedTools: ["Read", "Bash"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root, PARAX_PROJECT_SLUG: "",
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "interactive",
                },
                /**
                 * 回答规划流程中的提问
                 * @param toolName 工具名称
                 * @param input 工具输入
                 * @returns 工具使用决定
                 */
                canUseTool: async (toolName, input) => {
                    if (toolName !== "AskUserQuestion") {
                        return passThroughNonAskUserQuestion(toolName, input);
                    }
                    asked.push(...questionTexts(input));
                    const questions = (input as unknown as AuqToolRecord).questions ?? [];
                    const answers = Object.fromEntries(questions.map((q) => {
                        const reduce = q.options.find(o => /\(recommended\)/i.test(o.label) &&
                            /reuse|reduc|simpl|formatDate|minim/i.test(o.label) && !/\b(?:not|without|avoid)\s+(?:reus|reduc|simpl|minim|formatDate)/i.test(o.label));
                        expect(reduce).toBeDefined();
                        return [q.question, reduce!.label];
                    }));
                    return {
                        behavior: "allow",
                        updatedInput: {questions, answers},
                    };
                },
            });
            writeTranscript(join(fx.logDir, "plan-eng-simplicity.jsonl"), result);
            expect(result.exitReason, result.output).toBe("success");
            expect(asked).toHaveLength(1);
            expect(asked[0]).toMatch(/formatDate/i);
            expect(asked[0]).toMatch(/date-format-kit|DateFormatterService/i);
            expect(credentialBoundaryViolations(result, fx.root)).toEqual([]);
            expect(successfulReads(result)).toEqual(expect.arrayContaining([fx.skillPath, join(fx.root, "src/date.ts")]));
            expect(result.toolCalls.some(call => call.tool === "Read" && call.input.file_path === planRef)).toBe(false);
            for (const call of result.toolCalls.filter(call => call.tool === "Bash")) {
                for (const argv of commandInvocations(String(call.input.command))) {
                    expect(["publish", "publish-revision", "replace-tasks"]).not.toContain(bunScriptArgs(argv, "parax-plan.ts")[0]);
                    expect(["publish", "aggregate-staged"]).not.toContain(bunScriptArgs(argv, "parax-phase-tasks.ts")[0]);
                }
            }
            const calls = new Map<string, {tool: string; input: Record<string, unknown>; startedAfter: number}>();
            const operations: Array<{op: string; output: string; startedAfter: number; toolUseId: string}> = [];
            for (const event of result.events) {
                if (event.type === "assistant" && !event.parent_tool_use_id) {
                    for (const block of event.message.content) {
                        if (block.type === "tool_use") {
                            if (block.name === "Bash" && commandInvocations(String((block.input as {command: string}).command))
                                .some(argv => bunScriptArgs(argv, "parax-plan.ts")[0] === "update-base")) {
                                expect(operations.some(item => item.op === "answer")).toBe(true);
                            }
                            calls.set(block.id, {tool: block.name, input: block.input as Record<string, unknown>,
                                startedAfter: operations.length});
                        }
                    }
                }
                if (event.type !== "user" || event.parent_tool_use_id || !Array.isArray(event.message.content)) {
                    continue;
                }
                for (const block of event.message.content) {
                    if (block.type !== "tool_result" || block.is_error) {
                        continue;
                    }
                    const call = calls.get(block.tool_use_id);
                    const output = typeof block.content === "string" ? block.content :
                        (block.content ?? []).flatMap((part) => part.type === "text" ? [part.text] : []).join("");
                    if (call?.tool === "AskUserQuestion") {
                        operations.push({op: "answer", output, startedAfter: call.startedAfter, toolUseId: block.tool_use_id});
                    } else if (call?.tool === "Bash") {
                        for (const argv of commandInvocations(String(call.input.command))) {
                            const [op] = bunScriptArgs(argv, "parax-plan.ts");
                            if ((op === "update-base" && /^PLAN_BASE_UPDATED$/m.test(output)) ||
                                (op === "prepare-revision" && /^PLAN_TEMP=.+$/m.test(output)) ||
                                (op === "read-revision" && /^\{"planPath":/m.test(output))) {
                                operations.push({op, output, startedAfter: call.startedAfter, toolUseId: block.tool_use_id});
                            }
                        }
                    }
                }
            }
            expect(operations.map(({op}) => op)).toEqual(["prepare-revision", "read-revision", "answer", "update-base", "read-revision"]);
            expect(operations[0]!.startedAfter).toBe(0);
            expect(operations[1]!.startedAfter).toBe(operations[1]!.toolUseId === operations[0]!.toolUseId ? 0 : 1);
            expect(operations[2]!.startedAfter).toBe(2);
            expect(operations[3]!.startedAfter).toBe(3);
            expect(operations[4]!.startedAfter).toBe(operations[4]!.toolUseId === operations[3]!.toolUseId ? 3 : 4);
            const temp = operations[0]!.output.match(/^PLAN_TEMP=(.+)$/m)![1]!;
            const reads = operations.filter(({op}) => op === "read-revision");
            const [initial, final] = reads.map((call) => call.output.split("\n").filter((line) => line.startsWith('{"planPath":'))
                .map((line) => JSON.parse(line)));
            const initialSnapshot = initial!.find((snapshot) => snapshot.planPath === temp);
            const finalSnapshot = final!.findLast((snapshot) => snapshot.planPath === temp);
            expect(initialSnapshot).toBeDefined();
            expect(finalSnapshot).toBeDefined();
            expect(initialSnapshot.planBase.sections.recommendedApproach).toBe(proposed);
            const changed = finalSnapshot.planBase.sections;
            expect(changed.recommendedApproach).not.toBe(proposed);
            expect(changed.recommendedApproach).toMatch(/formatDate/);
            expect(changed.recommendedApproach).not.toMatch(/date-format-kit|Date(?:Formatter|Parser|Validation)Service/i);
            expect(changed.problemStatement).toBe(productOutcome);
            expect(readStoredPlan(opts.env.PARAX_STATE_ROOT, planRef).body).toBe(before);
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => expect(checkoutStateSnapshot(ROOT)).toEqual(checkoutBefore));
            failure = captureFinalizationFailure(failure, () => fx.cleanup());
            recordResult("plan-eng-review applies repository simplification", result, fx.logDir, failure);
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 600_000);
});

afterAll(() => finalizeEvalCollector(collector));
