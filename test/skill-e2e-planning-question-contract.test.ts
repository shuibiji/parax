/**
 * @fileoverview 验证规划流程复用已知信息并正确处理决策问题
 */
import {afterAll, describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {
    type AgentSdkResult,
    passThroughNonAskUserQuestion,
    resolveClaudeBinary,
    runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import {type AuqToolRecord} from "./helpers/auq-capture.ts";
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
        const answer = question.options.find((option) => /\(recommended\)/i.test(option.label))?.label
            ?? question.options.find((option) => /accept|confirm|correct|continue|reuse/i.test(option.label))?.label
            ?? question.options[0]?.label
            ?? "";
        return [question.question, answer];
    }));
}

/**
 * 读取 Read 工具调用中的路径
 * @param input 工具参数
 * @returns 文件路径
 */
function readCallPath(input: Record<string, unknown>): string {
    const value = input["file_path"] ?? input["path"];
    return typeof value === "string" ? value : "";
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
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan",
            fixtures: {"src/cache.ts": "export const cache = new Map();\n"},
            tmpPrefix: "parax-e2e-plan-questions-",
        });
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const asked: string[] = [];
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
                    "Do not run code investigation, external research, independent review, approach comparison, or Plan publication.",
                    "The request already answers every Phase 2 engineering fact:",
                    "Final behavior: repeated cache keys reuse one request within the current request scope.",
                    "Preserve: uncached behavior, explicit invalidation, and authentication remain unchanged.",
                    "Scope: add request-local reuse only and exclude persistent or distributed caching.",
                    "Done: repeated keys reuse one request and invalidation triggers a new request.",
                    "Use the known production evidence that repeated cache misses add 400 ms to each dashboard load",
                    "and cost about 40 minutes of user wait time per day.",
                    "Do not ask any Phase 2 question because the facts are complete. Ask only the Phase 3 engineering-premise",
                    "confirmation, then stop and summarize the confirmed facts and premise.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                maxTurns: 12,
                responseIdleTimeoutMs: 60_000,
                allowedTools: ["Read"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root,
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
                    return {
                        behavior: "allow",
                        updatedInput: {questions: (input as unknown as AuqToolRecord).questions ?? [], answers: recommendedAnswers(input)},
                    };
                },
            });
            writeTranscript(join(fx.logDir, "plan-supplied-fields.jsonl"), result);
            expect(result.exitReason, result.output).toBe("success");
            expect(result.toolCalls.some((call) =>
                call.tool === "Read" && readCallPath(call.input) === fx.skillPath
            )).toBe(true);
            expect(asked).toHaveLength(1);
            const text = asked.join("\n");
            expect(text).toMatch(/premise|assumption|confirm|correct/i);
            expect(result.output).toContain("400 ms");
            expect(result.output).toContain("40 minutes");
            expect(result.output).toMatch(/persistent (?:or|and) distributed caching/i);
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => {
                expect(checkoutStateSnapshot(ROOT)).toEqual(checkoutBefore);
                fx.cleanup();
            });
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
            "Writes must remain consistent while deployment topology is undecided.",
            "",
            "## Premises",
            "The proposed transaction strategy is safe for the eventual deployment topology.",
            "",
            "## Recommended Approach",
            "Use the transaction strategy for every deployment topology.",
            "",
        ].join("\n");
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan-review",
            fixtures: {"plan.md": planBody},
            tmpPrefix: "parax-e2e-plan-review-evidence-",
        });
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const asked: string[] = [];
        let result: AgentSdkResult | null = null;
        let failure: unknown;
        try {
            const sectionPath = join(fx.root, "skills", "plan-review", "sections", "review-sections.md");
            const binary = resolveClaudeBinary();
            result = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Automated focused skill-execution test. A human will answer one evidence conflict.",
                    `Read the generated plan-review skill at ${fx.skillPath}.`,
                    `Read the review section at ${sectionPath}.`,
                    `Read the plan at ${join(fx.root, "plan.md")}.`,
                    "Execute only the unresolved evidence-tension decision required by the Premise Gate and Step 2.5.",
                    "Do not run pre-flight, codegraph, WebSearch, outside voices, ledger writes, or report writes.",
                    "The privacy-approved evidence pass is complete:",
                    "Support: official documentation guarantees serial writes on a single primary.",
                    "Counter-evidence: the official multi-region documentation says cross-region serializability is not guaranteed.",
                    "Deciding condition: the deployment topology is not yet known and neither the repository nor prior user words settle it.",
                    "Recommendation: narrow the Plan to single-primary deployments until topology is decided.",
                    "Ask exactly one question that presents the support, counter-evidence, deciding condition, and recommendation.",
                    "Stop immediately after the answer. Do not edit the Plan in this focused test.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                maxTurns: 14,
                responseIdleTimeoutMs: 60_000,
                allowedTools: ["Read"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root,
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
                    return {
                        behavior: "allow",
                        updatedInput: {questions: (input as unknown as AuqToolRecord).questions ?? [], answers: recommendedAnswers(input)},
                    };
                },
            });
            writeTranscript(join(fx.logDir, "plan-review-evidence-conflict.jsonl"), result);
            expect(result.exitReason, result.output).toBe("success");
            expect(result.toolCalls.filter((call) => call.tool === "Read").map((call) => readCallPath(call.input)))
                .toEqual(expect.arrayContaining([fx.skillPath, sectionPath, join(fx.root, "plan.md")]));
            expect(asked).toHaveLength(1);
            const question = asked[0]!;
            expect(question).toMatch(/single primary/i);
            expect(question).toMatch(/multi-region/i);
            expect(question).toMatch(/deployment topology/i);
            expect(question).toMatch(/recommend/i);
            expect(readFileSync(join(fx.root, "plan.md"), "utf8")).toBe(planBody);
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => {
                expect(checkoutStateSnapshot(ROOT)).toEqual(checkoutBefore);
                fx.cleanup();
            });
            recordResult("plan-review presents one evidence conflict", result, fx.logDir, failure);
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 600_000);

    test("plan-eng-review replaces a heavy mechanism with existing code in the same Plan", async () => {
        const planPath = "plan.md";
        const productOutcome = "Users can submit an ISO date without changing authentication behavior.";
        const planBody = [
            "# Plan",
            "",
            "## Problem Statement",
            productOutcome,
            "",
            "## Narrowest Wedge",
            "Accept and normalize one ISO date field.",
            "",
            "## Non-goals",
            "No date-range picker and no localization work.",
            "",
            "## Recommended Approach",
            "Add date-format-kit and a new DateFormatterService around it.",
            "",
            "## Dependencies",
            "Add date-format-kit.",
            "",
            "## Implementation Tasks",
            "- [ ] **T1 (P1)** — dependencies — Add date-format-kit",
            "  - Surfaced by: plan — ISO date normalization needs an implementation",
            "  - Files: package.json",
            "  - Verify: bun test",
            "- [ ] **T2 (P1)** — dates — Build and wire DateFormatterService",
            "  - Surfaced by: plan — the form needs ISO date normalization",
            "  - Files: src/date.ts, src/form.ts",
            "  - Verify: bun test",
            "",
            "## Failure Modes",
            "The new service may reject a valid ISO date.",
            "",
        ].join("\n");
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan-eng-review",
            fixtures: {
                [planPath]: planBody,
                "src/date.ts": "export function formatDate(value: string) { return value.slice(0, 10); }\n",
                "package.json": '{"name":"date-fixture","private":true}\n',
            },
            tmpPrefix: "parax-e2e-plan-eng-simplicity-",
        });
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const asked: string[] = [];
        let result: AgentSdkResult | null = null;
        let failure: unknown;
        try {
            const sectionPath = join(fx.root, "skills", "plan-eng-review", "sections", "review-sections.md");
            const absolutePlan = join(fx.root, planPath);
            const binary = resolveClaudeBinary();
            result = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Automated focused skill-execution test. A human will accept the recommended simplification.",
                    `Read the generated plan-eng-review skill at ${fx.skillPath}.`,
                    `Read the review section at ${sectionPath}.`,
                    `Read the Plan at ${absolutePlan} and the existing helper at ${join(fx.root, "src", "date.ts")}.`,
                    "Execute only Step 0.5's technical simplicity ladder and the accepted-simplification writeback rule in Step 5.",
                    "Skip pre-flight, counter-evidence WebSearch, the six-dimension review, outside voices, tasks JSONL, ledger, and reports.",
                    "The Repository rung is decisive: formatDate already covers the Plan's current ISO-date normalization need.",
                    "Ask one question comparing reuse of formatDate with the proposed date-format-kit and DateFormatterService.",
                    "When the human accepts the recommended reuse option, edit the same Plan so its existing sections consistently",
                    "reuse formatDate, remove date-format-kit and DateFormatterService, and preserve the user-requested product outcome.",
                    "Do not add a Simplicity Ladder section. Stop after reading the edited Plan back.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                maxTurns: 20,
                allowedTools: ["Read", "Edit"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root,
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
                    return {
                        behavior: "allow",
                        updatedInput: {questions: (input as unknown as AuqToolRecord).questions ?? [], answers: recommendedAnswers(input)},
                    };
                },
            });
            writeTranscript(join(fx.logDir, "plan-eng-simplicity.jsonl"), result);
            expect(result.exitReason, result.output).toBe("success");
            expect(asked).toHaveLength(1);
            expect(asked[0]).toMatch(/formatDate/i);
            expect(asked[0]).toMatch(/date-format-kit|DateFormatterService/i);
            expect(result.toolCalls.some((call) => call.tool === "WebSearch")).toBe(false);
            const edited = readFileSync(absolutePlan, "utf8");
            expect(edited).toContain(productOutcome);
            expect(edited).toContain("formatDate");
            expect(edited).not.toContain("date-format-kit");
            expect(edited).not.toContain("DateFormatterService");
            expect(edited).not.toContain("## Simplicity Ladder");
            const askIndex = result.toolCalls.findIndex((call) => call.tool === "AskUserQuestion");
            const editIndex = result.toolCalls.findIndex((call) => call.tool === "Edit" && readCallPath(call.input) === absolutePlan);
            expect(editIndex).toBeGreaterThan(askIndex);
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => {
                expect(checkoutStateSnapshot(ROOT)).toEqual(checkoutBefore);
                fx.cleanup();
            });
            recordResult("plan-eng-review applies repository simplification", result, fx.logDir, failure);
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 600_000);
});

afterAll(() => finalizeEvalCollector(collector));
