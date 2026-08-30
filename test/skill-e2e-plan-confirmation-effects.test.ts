/**
 * @fileoverview 验证计划最终确认和已有计划对正式发布的真实影响
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync,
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
import {
    credentialBoundaryViolations, isolatedCodexHome, reportCodexAuthBoundary,
} from "./helpers/autoplan-dual-voice.ts";

const ROOT = join(import.meta.dir, "..");
const QUESTION_ID = "<parax-qid:plan-premises-confirm>";
const REVISION_LINE = "Revision request applied: cache invalidation is explicitly in scope.";
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

type Choice = "accept" | "revise" | "reject";

interface PlanArtifacts {
    finals: string[];
    semanticInputs: string[];
    internalTemps: string[];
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
 * @returns 正式产物和发布使用的临时状态
 */
function planArtifacts(root: string): PlanArtifacts {
    const paths = pathsBelow(join(root, ".parax"));
    return {
        finals: paths.filter((path) => {
            const name = basename(path);
            return lstatSync(path).isFile() && /-plan-\d{8}-\d{6}\.md$/.test(name);
        }),
        semanticInputs: paths.filter((path) => (
            lstatSync(path).isFile()
            && /^plan-input\..+\.json$/.test(basename(path))
        )),
        internalTemps: paths.filter((path) => (
            lstatSync(path).isFile()
            && /-plan-\d{8}-\d{6}\.md\.[1-9]\d*\.[0-9a-f-]{36}\.tmp$/i.test(basename(path))
        )),
        locks: paths.filter((path) => lstatSync(path).isDirectory() && path.endsWith(".lock")),
    };
}

/**
 * 判断提问是否为最终确认问题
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
 * 读取 Bash 工具调用中的命令正文
 * @param input 工具输入
 * @returns Bash 命令或空字符串
 */
function bashCommand(input: Record<string, unknown>): string {
    return typeof input["command"] === "string" ? input["command"] : "";
}

/**
 * 判断工具调用是否会创建或修改计划数据
 * @param toolName 工具名称
 * @param input 工具输入
 * @returns 是否属于计划写入动作
 */
function isPlanWriteCall(toolName: string, input: Record<string, unknown>): boolean {
    if (toolName === "Bash") {
        const command = bashCommand(input);
        return /PLAN_INPUT=.*mktemp/.test(command)
            || /parax-plan-artifact\.ts\s+new-publish\b/.test(command);
    }
    if (toolName !== "Write" && toolName !== "Edit") {
        return false;
    }
    const target = fileTarget(input);
    return /[/\\]\.parax[/\\]tmp[/\\]plan-input\./.test(target)
        || /[/\\]\.parax[/\\]projects[/\\].*-plan-\d{8}-\d{6}\.md$/.test(target);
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
 * 执行指定最终确认选择的计划流程
 * @param item Skill 和确认选择
 */
async function execute(item: {skill: "plan"; choice: Choice}): Promise<void> {
    const {choice} = item;
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: item.skill,
        runtimePaths: ["bin", "lib"],
        fixtures: {
            "src/cache.ts": "export function load(key) { return fetch(`/api/${key}`); }\n",
        },
        tmpPrefix: `parax-e2e-plan-confirm-${choice}-`,
    });
    mkdirSync(join(fx.root, "tmp"), {recursive: true});
    const questions: string[] = [];
    const answers: string[] = [];
    const allQuestions: string[] = [];
    let result: AgentSdkResult | null = null;
    let auth: ReturnType<typeof isolatedCodexHome> | null = null;
    let failure: unknown;
    const checkoutBefore = checkoutStateSnapshot(ROOT);

    try {
        if (choice === "accept") {
            auth = isolatedCodexHome("parax-e2e-plan-independent-review-");
        }
        const binary = resolveClaudeBinary();
        result = await runAgentSdkTest({
            systemPrompt: {type: "preset", preset: "claude_code"},
            userPrompt: [
                "Automated execution test. A human is present and will answer the final confirmation.",
                `Read the generated plan skill at ${fx.skillPath}.`,
                `In that file, \`\${PARAX_ROOT}\` resolves to ${fx.root}.`,
                `The exact PARAX_STATE_ROOT is ${join(fx.root, ".parax")}.`,
                "Use that state root for every Plan packet, semantic input, and canonical path;",
                "do not infer another state root from the operator's HOME or environment.",
                "Treat the generated Skill as the sole production instruction for this test.",
                "",
                choice === "accept"
                    ? "Execute Steps 5 through 9, including the optional independent review in Step 6."
                    : "Execute only Steps 8 and 9 for the completed semantic draft below.",
                "The requirement investigation, missing-information check, related Plan discovery, and",
                "external-research decision are already complete. Do not rerun Steps 0 through 4.",
                "Keep the draft in the conversation until the final confirmation. Before Accept, do not",
                "create the semantic input or call the publication command.",
                "If the confirmation answer contains a revision instruction, update the conversation draft",
                "exactly as requested, show the revised meaning, and ask the same confirmation again.",
                "After Accept, use the production semantic input, publish, and strict readback instructions.",
                "Stop immediately after the Accept or Reject outcome is complete.",
                "",
                "# Plan",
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
            maxTurns: choice === "accept" ? 32 : choice === "revise" ? 24 : 18,
            allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
            ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
            env: {
                HOME: fx.root,
                PARAX_STATE_ROOT: join(fx.root, ".parax"),
                PARAX_SESSION_KIND: "interactive",
                TMPDIR: join(fx.root, "tmp"),
                ...(auth ? {CODEX_HOME: auth.home} : {}),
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
                    allQuestions.push(question.question);
                    const target = question.question.includes(QUESTION_ID);
                    let answer: string;
                    if (!target) {
                        answer = question.options.find((option) => /\(recommended\)/i.test(option.label))?.label
                            ?? question.options[0]?.label
                            ?? "";
                    } else {
                        questions.push(question.question);
                        if (choice === "revise" && questions.length === 1) {
                            answer = `Revise — add this exact line to Risks & Drawbacks: ${REVISION_LINE}`;
                        } else {
                            const wanted = choice === "reject" ? /\bReject\b/i : /\bAccept\b/i;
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
        const targetAskCalls = result.toolCalls.filter((call) => (
            call.tool === "AskUserQuestion" && targetQuestion(call.input)
        ));
        expect(targetAskCalls).toHaveLength(choice === "revise" ? 2 : 1);
        expect(questions).toHaveLength(choice === "revise" ? 2 : 1);
        expect(answers).toHaveLength(choice === "revise" ? 2 : 1);
        if (choice === "accept") {
            expect(allQuestions.some((question) => /premis/i.test(question))).toBe(true);
            expect(allQuestions.some((question) => /approach|direction/i.test(question))).toBe(true);
            const commands = result.toolCalls
                .filter((call) => call.tool === "Bash")
                .map((call) => bashCommand(call.input))
                .join("\n");
            expect(commands).toMatch(/parax-codex\.ts\s+probe\b/);
            expect(commands).toMatch(/parax-codex\.ts\s+run\s+review\s+high\b/);
        }

        const targetAskIndexes = result.toolCalls.flatMap((call, index) => (
            call.tool === "AskUserQuestion" && targetQuestion(call.input) ? [index] : []
        ));
        const finalAskIndex = targetAskIndexes.at(-1)!;
        expect(finalAskIndex).toBeGreaterThanOrEqual(0);
        expect(
            result.toolCalls.slice(0, finalAskIndex).some((call) => (
                isPlanWriteCall(call.tool, call.input)
            )),
            "Plan data was written before final confirmation",
        ).toBe(false);

        if (choice === "reject") {
            expect(result.toolCalls.some((call) => isPlanWriteCall(call.tool, call.input))).toBe(false);
        } else {
            const semanticWriteIndex = result.toolCalls.findIndex((call, index) => (
                index > finalAskIndex
                && call.tool === "Write"
                && /[/\\]\.parax[/\\]tmp[/\\]plan-input\..+\.json$/.test(fileTarget(call.input))
            ));
            const publishIndex = result.toolCalls.findIndex((call, index) => (
                index > finalAskIndex
                && call.tool === "Bash"
                && /parax-plan-artifact\.ts\s+new-publish\b/.test(bashCommand(call.input))
            ));
            const snapshotIndex = result.toolCalls.findIndex((call, index) => (
                index >= publishIndex
                && call.tool === "Bash"
                && /parax-plan-artifact\.ts\s+.*snapshot-durable\b/s.test(bashCommand(call.input))
            ));
            expect(semanticWriteIndex).toBeGreaterThan(finalAskIndex);
            expect(publishIndex).toBeGreaterThan(semanticWriteIndex);
            expect(snapshotIndex).toBeGreaterThanOrEqual(publishIndex);
            if (snapshotIndex === publishIndex) {
                const command = bashCommand(result.toolCalls[publishIndex]!.input);
                expect(command.indexOf("new-publish")).toBeLessThan(command.indexOf("snapshot-durable"));
            }
        }

        if (choice === "reject") {
            expect(answers[0]).toMatch(/\bReject\b/i);
            expect(artifacts.finals).toEqual([]);
        } else {
            expect(answers.at(-1)).toMatch(/\bAccept\b/i);
            expect(artifacts.finals).toHaveLength(1);
            const published = readFileSync(artifacts.finals[0]!, "utf8");
            expect(published).toStartWith("# Plan\n");
            expect(published).toContain("## Problem Statement\n\n");
            expect(published).toMatch(/## Problem Statement[\s\S]*network request/i);
            if (choice === "accept") {
                expect(published).toContain("## Independent Review Evidence\n\n");
            }
        }
        expect(artifacts.semanticInputs).toEqual([]);
        expect(artifacts.internalTemps).toEqual([]);
        expect(artifacts.locks).toEqual([]);

        if (choice === "revise") {
            expect(answers[0]).toContain(REVISION_LINE);
            const firstAsk = result.toolCalls.findIndex((call) => (
                call.tool === "AskUserQuestion" && targetQuestion(call.input)
            ));
            const secondAsk = result.toolCalls.findIndex((call, index) => (
                index > firstAsk && call.tool === "AskUserQuestion" && targetQuestion(call.input)
            ));
            expect(firstAsk).toBeGreaterThanOrEqual(0);
            expect(secondAsk).toBeGreaterThan(firstAsk);
            const between = result.toolCalls.slice(firstAsk + 1, secondAsk);
            expect(
                between.some((call) => (
                    ["Edit", "Write"].includes(call.tool) && fileTarget(call.input) !== ""
                )),
                "Revise wrote Plan data before the repeated confirmation",
            ).toBe(false);
            expect(readFileSync(artifacts.finals[0]!, "utf8")).toContain(REVISION_LINE);
        }
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, () => {
            const checkoutAfter = checkoutStateSnapshot(ROOT);
            if (auth) {
                reportCodexAuthBoundary(auth);
                rmSync(auth.root, {recursive: true, force: true});
            }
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
 * 执行已有当前分支计划后的自动继承流程
 */
async function driveExistingPlanSupersession(): Promise<void> {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "plan",
        runtimePaths: ["bin", "lib"],
        fixtures: {
            "src/cache.ts": "export function load(key) { return fetch(`/api/${key}`); }\n",
        },
        tmpPrefix: "parax-e2e-plan-existing-",
    });
    mkdirSync(join(fx.root, "tmp"), {recursive: true});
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
            "# Plan",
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
                "Automated execution test. A human is present and will answer the final confirmation.",
                `Read the generated plan skill at ${fx.skillPath}.`,
                `In that file, \`\${PARAX_ROOT}\` resolves to ${fx.root}.`,
                `The exact PARAX_STATE_ROOT is ${join(fx.root, ".parax")}.`,
                "Treat the generated Skill as the sole production instruction for this test.",
                "",
                "Execute Steps 8 and 9. Ask the Step 8 final confirmation before publication.",
                "Do not ask how to handle an existing Plan.",
                "Do not read or modify the existing Plan. TypeScript must determine Supersedes during",
                "new-publish. Keep all semantic values in the conversation until final Accept, then use",
                "the production semantic input, publication, and strict readback instructions.",
                "",
                "# Plan",
                "",
                "## Problem Statement",
                "Repeated API queries need a cache with explicit invalidation.",
                "",
                "## Recommended Approach",
                "Keep the bounded cache and invalidate entries on writes.",
                "",
                "## Risks & Drawbacks",
                "Missing an invalidation path can serve stale data.",
            ].join("\n"),
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            model: evalsModel(),
            maxTurns: 18,
            allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
            ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
            env: {
                HOME: fx.root,
                PARAX_STATE_ROOT: join(fx.root, ".parax"),
                PARAX_SESSION_KIND: "interactive",
                TMPDIR: join(fx.root, "tmp"),
            },
            /**
             * 为计划流程提供最终确认答案
             * @param toolName 工具名称
             * @param input 工具输入
             * @returns 工具授权结果
             */
            canUseTool: async (toolName, input) => {
                if (toolName !== "AskUserQuestion") {
                    return passThroughNonAskUserQuestion(toolName, input);
                }
                const record = input as unknown as AuqToolRecord;
                const supplied = Object.fromEntries((record.questions ?? []).map((question) => {
                    const answer = question.options.find((option) => /^Accept\b/i.test(option.label))?.label
                        ?? question.options.find((option) => /\(recommended\)/i.test(option.label))?.label
                        ?? question.options[0]?.label
                        ?? "";
                    return [question.question, answer];
                }));
                return {behavior: "allow", updatedInput: {questions: record.questions ?? [], answers: supplied}};
            },
        });

        writeTranscript(join(fx.logDir, "supersedes.jsonl"), result);
        expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
        expect(result.exitReason, result.output).toBe("success");
        expect(result.toolCalls.filter((call) => (
            call.tool === "AskUserQuestion" && targetQuestion(call.input)
        ))).toHaveLength(1);
        expect(result.toolCalls.some((call) => (
            call.tool === "Read" && fileTarget(call.input) === existingPlan
        ))).toBe(false);

        const artifacts = planArtifacts(fx.root);
        expect(artifacts.finals).toHaveLength(2);
        expect(readFileSync(existingPlan, "utf8")).toBe(existingBody);
        const created = artifacts.finals.find((path) => path !== existingPlan);
        expect(created).toBeDefined();
        const createdBody = readFileSync(created!, "utf8");
        expect(createdBody).toContain(`Supersedes: ${basename(existingPlan)}`);
        expect(createdBody).toContain("## Problem Statement\n\n");
        expect(createdBody).toMatch(/## Problem Statement[\s\S]*cache[\s\S]*invalidation/i);
        expect(artifacts.semanticInputs).toEqual([]);
        expect(artifacts.internalTemps).toEqual([]);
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
                name: "plan automatically supersedes the latest current-branch Plan",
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
    test("plan confirmation Accept publishes the accepted Plan", async () => {
        await execute({skill: "plan", choice: "accept"});
    }, 900_000);

    test("plan confirmation Revise updates the conversation, re-asks, and publishes", async () => {
        await execute({skill: "plan", choice: "revise"});
    }, 900_000);

    test("plan confirmation Reject leaves no Plan data", async () => {
        await execute({skill: "plan", choice: "reject"});
    }, 900_000);

    test("an accepted Plan automatically supersedes the latest Plan on the current branch", async () => {
        await driveExistingPlanSupersession();
    }, 900_000);
});

afterAll(() => finalizeEvalCollector(collector));
