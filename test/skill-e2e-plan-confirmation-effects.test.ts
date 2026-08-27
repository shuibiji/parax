/**
 * @fileoverview 验证计划确认选择对暂存和发布产物的真实影响
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync,
} from "node:fs";
import {spawnSync} from "node:child_process";
import {basename, join} from "node:path";

import {
    type AgentSdkResult, passThroughNonAskUserQuestion, resolveClaudeBinary,
    runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import {type AuqToolRecord} from "./helpers/auq-capture.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval,
    setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";

const ROOT = join(import.meta.dir, "..");
const QUESTION_ID = "<parax-qid:plan-premises-confirm>";
const REVISION_LINE = "Revision request applied: cache invalidation is explicitly in scope.";
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

type Choice = "accept" | "revise" | "reject";

interface PlanArtifacts {
    finals: string[];
    partials: string[];
    locks: string[];
}

/**
 * 递归列出目录内容
 * @param root 起始目录
 * @returns 子路径
 */
function pathsBelow(root: string): string[] {
    if (!existsSync(root)) {
        return [];
    }
    return readdirSync(root).flatMap((entry) => {
        const path = join(root, entry);
        return lstatSync(path).isDirectory() ? [path, ...pathsBelow(path)] : [path];
    });
}

/**
 * 查找计划产物
 * @param root 夹具根目录
 * @returns 草稿和正式产物
 */
function planArtifacts(root: string): PlanArtifacts {
    const paths = pathsBelow(join(root, ".parax", "projects"));
    return {
        finals: paths.filter((path) => {
            const name = basename(path);
            return lstatSync(path).isFile() && /-plan-\d{8}-\d{6}\.md$/.test(name);
        }),
        partials: paths.filter((path) => lstatSync(path).isFile() && path.endsWith(".md.partial")),
        locks: paths.filter((path) => lstatSync(path).isDirectory() && path.endsWith(".md.lock")),
    };
}

/**
 * 判断提问是否为目标确认问题
 * @param input 提问输入
 * @returns 是否匹配
 */
function targetQuestion(input: Record<string, unknown>): boolean {
    const record = input as unknown as AuqToolRecord;
    return (record.questions ?? []).some((question) => question.question.includes(QUESTION_ID));
}

/**
 * 读取工具调用的目标文件
 * @param input 工具输入
 * @returns 文件路径
 */
function fileTarget(input: Record<string, unknown>): string {
    const value = input["file_path"] ?? input["path"];
    return typeof value === "string" ? value : "";
}

/**
 * 写入代理运行记录
 * @param path 输出路径
 * @param result 运行结果
 */
function writeTranscript(path: string, result: AgentSdkResult): void {
    writeFileSync(
        path,
        result.events.map((event) => JSON.stringify(event)).join("\n") + "\n",
        "utf8",
    );
}

/**
 * 执行指定确认选择的计划流程
 * @param choice 确认选择
 */
async function drive(choice: Choice): Promise<void> {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "plan",
        runtimePaths: ["bin", "lib"],
        fixtures: {
            "src/cache.ts": "export function load(key) { return fetch(`/api/${key}`); }\n",
        },
        tmpPrefix: `parax-e2e-plan-confirm-${choice}-`,
    });
    const questions: string[] = [];
    const answers: string[] = [];
    let result: AgentSdkResult | null = null;
    let failure: unknown;
    const checkoutBefore = checkoutStateSnapshot(ROOT);

    try {
        const binary = resolveClaudeBinary();
        result = await runAgentSdkTest({
            systemPrompt: {type: "preset", preset: "claude_code"},
            userPrompt: [
                "Automated execution test. A human is present and will answer the confirmation.",
                `Read the generated plan skill at ${fx.skillPath}.`,
                `Then read ${join(fx.root, "skills", "plan", "sections", "plan-writing.md")} in full.`,
                `In those files, \`\${PARAX_ROOT}\` resolves to ${fx.root}.`,
                "",
                "Execute only Step 6.2 and Step 6.3 for the completed draft below.",
                "Do not run Steps 1-5, outside voices, learnings, routing injection, or any other question.",
                "Use the production prepare, readback, confirmation, publish, and cleanup instructions.",
                "If the confirmation answer contains a revision instruction, edit the staged draft exactly",
                "as requested, read the staged file back, and ask the same confirmation again.",
                "Stop immediately after the Accept or Reject outcome is complete.",
                "",
                "# Plan: Add query caching",
                "",
                "## Problem Statement",
                "Repeated API queries perform the same network request.",
                "",
                "## Recommended Approach",
                "Add a bounded in-memory cache around src/cache.ts and invalidate entries explicitly.",
                "",
                "## Risks & Drawbacks",
                "Stale entries are possible unless invalidation remains in scope.",
            ].join("\n"),
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            model: evalsModel(),
            maxTurns: choice === "revise" ? 24 : 18,
            allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
            ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
            env: {
                HOME: fx.root,
                PARAX_STATE_ROOT: join(fx.root, ".parax"),
                PARAX_SESSION_KIND: "interactive",
            },
            /**
             * 为计划流程提供交互答案
             * @param toolName 工具名称
             * @param input 工具输入
             * @returns 工具授权结果
             */
            canUseTool: async (toolName, input) => {
                if (toolName !== "AskUserQuestion") {
                    return passThroughNonAskUserQuestion(toolName, input);
                }
                const record = input as unknown as AuqToolRecord;
                const supplied: Record<string, string> = {};
                for (const question of record.questions ?? []) {
                    const target = question.question.includes(QUESTION_ID);
                    let answer: string;
                    if (!target) {
                        answer = question.options.find((option) => /\(recommended\)/i.test(option.label))?.label ??
                            question.options[0]?.label ?? "";
                    } else {
                        questions.push(question.question);
                        if (choice === "revise" && questions.length === 1) {
                            answer = `Revise — add this exact line to the staged plan: ${REVISION_LINE}`;
                        } else {
                            const wanted = choice === "reject" ? /^Reject\b/i : /^Accept\b/i;
                            answer = question.options.find((option) => wanted.test(option.label))?.label ?? "";
                        }
                        answers.push(answer);
                    }
                    supplied[question.question] = answer;
                }
                return {behavior: "allow", updatedInput: {questions: record.questions ?? [], answers: supplied}};
            },
        });

        writeTranscript(join(fx.logDir, `${choice}.jsonl`), result);
        expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
        expect(result.exitReason, result.output).toBe("success");

        const artifacts = planArtifacts(fx.root);
        const targetAskCalls = result.toolCalls.filter((call) =>
            call.tool === "AskUserQuestion" && targetQuestion(call.input)
        );
        expect(targetAskCalls).toHaveLength(choice === "revise" ? 2 : 1);
        expect(questions).toHaveLength(choice === "revise" ? 2 : 1);
        expect(answers).toHaveLength(choice === "revise" ? 2 : 1);

        if (choice === "reject") {
            expect(answers[0]).toMatch(/^Reject\b/i);
            expect(artifacts.finals).toEqual([]);
        } else {
            expect(answers.at(-1)).toMatch(/^Accept\b/i);
            expect(artifacts.finals).toHaveLength(1);
            expect(readFileSync(artifacts.finals[0]!, "utf8"))
                .toContain("# Plan: Add query caching");
        }
        expect(artifacts.partials).toEqual([]);
        expect(artifacts.locks).toEqual([]);

        if (choice === "revise") {
            expect(answers[0]).toContain(REVISION_LINE);
            const firstAsk = result.toolCalls.findIndex((call) =>
                call.tool === "AskUserQuestion" && targetQuestion(call.input)
            );
            const secondAsk = result.toolCalls.findIndex((call, index) =>
                index > firstAsk && call.tool === "AskUserQuestion" && targetQuestion(call.input)
            );
            expect(firstAsk).toBeGreaterThanOrEqual(0);
            expect(secondAsk).toBeGreaterThan(firstAsk);
            const between = result.toolCalls.slice(firstAsk + 1, secondAsk);
            expect(
                between.some((call) => ["Edit", "Write"].includes(call.tool) &&
                    fileTarget(call.input).endsWith(".md.partial")),
                "Revise did not edit the staged plan before asking again",
            ).toBe(true);
            expect(
                between.some((call) => call.tool === "Read" &&
                    fileTarget(call.input).endsWith(".md.partial")),
                "Revise did not read the staged plan back before asking again",
            ).toBe(true);
            expect(readFileSync(artifacts.finals[0]!, "utf8")).toContain(REVISION_LINE);
        }

    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, () => {
            const checkoutAfter = checkoutStateSnapshot(ROOT);
            fx.cleanup();
            expect(checkoutAfter).toEqual(checkoutBefore);
        });
        if (result) {
            recordEval(collector, {
                name: `plan confirmation ${choice}`,
                suite: "plan decision effects",
                passed: failure === undefined,
                result: {...result, duration: result.durationMs},
                transcriptDir: fx.logDir,
                ...(failure === undefined ? {} : {
                    error: failure instanceof Error ? failure.message : String(failure),
                }),
            });
        }
    }
    if (failure !== undefined) {
        throw failure;
    }
}

/**
 * 执行独立需求的计划流程
 */
async function driveSeparateRequirement(): Promise<void> {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "plan",
        runtimePaths: ["bin", "lib"],
        fixtures: {
            "src/cache.ts": "export function load(key) { return fetch(`/api/${key}`); }\n",
        },
        tmpPrefix: "parax-e2e-plan-separate-requirement-",
    });
    const checkoutBefore = checkoutStateSnapshot(ROOT);
    let result: AgentSdkResult | null = null;
    let failure: unknown;

    try {
        const slugResult = spawnSync("bun", [join(fx.root, "bin", "parax-slug.ts")], {
            cwd: fx.root,
            encoding: "utf8",
            env: {...process.env, HOME: fx.root},
        });
        expect(slugResult.status, slugResult.stderr).toBe(0);
        const planDir = join(fx.root, ".parax", "projects", slugResult.stdout.trim());
        mkdirSync(planDir, {recursive: true});
        const existingPlan = join(planDir, "tester-main-plan-20260820-000000.md");
        const existingBody = [
            "# Plan: Add query caching",
            "",
            "## Problem Statement",
            "Repeated API queries need an in-memory cache.",
            "",
        ].join("\n");
        writeFileSync(existingPlan, existingBody, "utf8");

        const binary = resolveClaudeBinary();
        result = await runAgentSdkTest({
            systemPrompt: {type: "preset", preset: "claude_code"},
            userPrompt: [
                "Automated execution test. A human is present and will answer both decisions.",
                `Read the generated plan skill at ${fx.skillPath}.`,
                `Then read ${join(fx.root, "skills", "plan", "sections", "plan-writing.md")} in full.`,
                `In those files, \`${"${PARAX_ROOT}"}\` resolves to ${fx.root}.`,
                "",
                `The active exact plan is ${existingPlan}, but the new request is a separate requirement:`,
                "add bounded retries for transient request failures. Do not correct or replace the caching plan.",
                "Execute the Step 0 active-plan decision. When the human chooses a separate requirement,",
                "carry PLAN_PUBLICATION_MODE=new through Step 6.2 and Step 6.3 for the completed draft below.",
                "Skip Steps 1-5, outside voices, learnings, routing injection, and unrelated questions.",
                "Use the production prepare, readback, confirmation, publish, and cleanup instructions.",
                "Stop immediately after the accepted new requirement is published.",
                "",
                "# Plan: Add bounded request retries",
                "",
                "## Problem Statement",
                "Transient request failures currently fail without a retry.",
                "",
                "## Recommended Approach",
                "Retry transient failures at most twice with a fixed delay.",
                "",
                "## Risks & Drawbacks",
                "Retries add latency and must not apply to permanent failures.",
            ].join("\n"),
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            model: evalsModel(),
            maxTurns: 24,
            allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
            ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
            env: {
                HOME: fx.root,
                PARAX_STATE_ROOT: join(fx.root, ".parax"),
                PARAX_SESSION_KIND: "interactive",
            },
            /**
             * 为计划流程提供交互答案
             * @param toolName 工具名称
             * @param input 工具输入
             * @returns 工具授权结果
             */
            canUseTool: async (toolName, input) => {
                if (toolName !== "AskUserQuestion") {
                    return passThroughNonAskUserQuestion(toolName, input);
                }
                const record = input as unknown as AuqToolRecord;
                const supplied: Record<string, string> = {};
                for (const question of record.questions ?? []) {
                    const separate = question.options.find((option) =>
                        /separate requirement/i.test(option.label)
                    );
                    const accept = question.question.includes(QUESTION_ID)
                        ? question.options.find((option) => /^Accept\b/i.test(option.label))
                        : undefined;
                    supplied[question.question] = separate?.label ?? accept?.label ??
                        question.options.find((option) => /\(recommended\)/i.test(option.label))?.label ??
                        question.options[0]?.label ?? "";
                }
                return {behavior: "allow", updatedInput: {questions: record.questions ?? [], answers: supplied}};
            },
        });

        writeTranscript(join(fx.logDir, "separate-requirement.jsonl"), result);
        expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
        expect(result.exitReason, result.output).toBe("success");
        const separateCalls = result.toolCalls.filter((call) => {
            if (call.tool !== "AskUserQuestion") {
                return false;
            }
            const record = call.input as unknown as AuqToolRecord;
            return (record.questions ?? []).some((question) =>
                question.options.some((option) => /separate requirement/i.test(option.label))
            );
        });
        expect(separateCalls).toHaveLength(1);
        expect(result.toolCalls.filter((call) =>
            call.tool === "AskUserQuestion" && targetQuestion(call.input)
        )).toHaveLength(1);
        expect(result.toolCalls.some((call) =>
            call.tool === "Read" && fileTarget(call.input) === existingPlan
        )).toBe(true);

        const artifacts = planArtifacts(fx.root);
        expect(artifacts.finals).toHaveLength(2);
        expect(readFileSync(existingPlan, "utf8")).toBe(existingBody);
        const created = artifacts.finals.find((path) => path !== existingPlan);
        expect(created).toBeDefined();
        expect(readFileSync(created!, "utf8")).toContain("# Plan: Add bounded request retries");
        expect(artifacts.partials).toEqual([]);
        expect(artifacts.locks).toEqual([]);
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, () => {
            const checkoutAfter = checkoutStateSnapshot(ROOT);
            fx.cleanup();
            expect(checkoutAfter).toEqual(checkoutBefore);
        });
        if (result) {
            recordEval(collector, {
                name: "plan creates a later separate requirement",
                suite: "plan decision effects",
                passed: failure === undefined,
                result: {...result, duration: result.durationMs},
                transcriptDir: fx.logDir,
                ...(failure === undefined ? {} : {
                    error: failure instanceof Error ? failure.message : String(failure),
                }),
            });
        }
    }
    if (failure !== undefined) {
        throw failure;
    }
}

describeE2E("plan confirmation choices change publication state", () => {
    test("plan confirmation Accept publishes the staged plan", async () => {
        await drive("accept");
    }, 900_000);

    test("plan confirmation Revise edits, reads back, re-asks, and publishes", async () => {
        await drive("revise");
    }, 900_000);

    test("plan confirmation Reject cleans staging without publication", async () => {
        await drive("reject");
    }, 900_000);

    test("a later separate requirement preserves the earlier plan", async () => {
        await driveSeparateRequirement();
    }, 900_000);
});

afterAll(() => finalizeEvalCollector(collector));
