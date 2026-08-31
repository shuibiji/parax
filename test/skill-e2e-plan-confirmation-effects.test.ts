/**
 * @fileoverview 验证计划最终确认和已有计划对正式发布的真实影响
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from "node:fs";
import {spawnSync} from "node:child_process";
import {basename, dirname, join} from "node:path";

import {
    PLAN_FILE_PATTERN,
    checkPlanArtifactShape,
    extractPlanBase,
} from "../lib/plan-artifact.ts";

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
const QUESTION_ID = "<parax-qid:plan-publication-approve>";
const REVISION_LINE = "Revision request applied: cache invalidation is explicitly in scope.";
const RESTART_QUESTION = "Restarted Phase 2 — choose explicit invalidation or TTL?";
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

type Choice = "accept" | "revise" | "restart";

interface PlanArtifacts {
    finals: string[];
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
        internalTemps: paths.filter((path) => (
            lstatSync(path).isFile()
            && /-plan-\d{8}-\d{6}\.md\.[1-9]\d*\.[0-9a-f-]{36}\.tmp$/i.test(basename(path))
        )),
        locks: paths.filter((path) => lstatSync(path).isDirectory() && path.endsWith(".lock")),
    };
}

/**
 * 解析隔离仓库的固定 Plan 产物目录
 * @param root 隔离仓库根目录
 * @returns 当前项目的固定 Plan 目录
 */
function expectedPlanDir(root: string): string {
    const slug = spawnSync("bun", [join(root, "bin", "parax-slug.ts")], {
        cwd: root,
        encoding: "utf8",
        env: {
            ...process.env,
            HOME: root,
            PARAX_STATE_ROOT: join(root, ".parax"),
        },
    });
    expect(slug.status, slug.stderr).toBe(0);
    return join(root, ".parax", "projects", slug.stdout.trim());
}

/**
 * 判断提问是否为最终确认问题
 * @param input 提问输入
 * @returns 是否匹配
 */
function targetQuestion(input: Record<string, unknown>): boolean {
    const record = input as unknown as AuqToolRecord;
    return (record.questions ?? []).some((question) => (
        question.question.includes(QUESTION_ID)
        && question.question.includes("Complete Plan draft")
    ));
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
 * 读取匹配工具调用的结果正文
 * @param events SDK 事件流
 * @param toolName 工具名称
 * @param matches 工具输入匹配器
 * @returns 工具结果正文或空字符串
 */
function toolOutput(
    events: AgentSdkResult["events"],
    toolName: string,
    matches: (input: Record<string, unknown>) => boolean,
): string {
    let toolUseId = "";
    for (const event of events) {
        const record = event as unknown as {
            type?: string;
            message?: {content?: unknown[]};
        };
        for (const item of record.message?.content ?? []) {
            const block = item as {
                type?: string;
                id?: string;
                name?: string;
                input?: Record<string, unknown>;
                tool_use_id?: string;
                content?: unknown;
            };
            if (
                record.type === "assistant"
                && block.type === "tool_use"
                && block.name === toolName
                && matches(block.input ?? {})
            ) {
                toolUseId = block.id ?? "";
            }
            if (
                record.type === "user"
                && block.type === "tool_result"
                && block.tool_use_id === toolUseId
                && toolUseId !== ""
            ) {
                return typeof block.content === "string"
                    ? block.content
                    : JSON.stringify(block.content);
            }
        }
    }
    return "";
}

/**
 * 判断工具调用是否会创建或修改计划数据
 * @param toolName 工具名称
 * @param input 工具输入
 * @returns 是否属于计划写入动作
 */
function isPlanWriteCall(toolName: string, input: Record<string, unknown>): boolean {
    if (toolName === "Bash") {
        return /parax-plan\.ts\s+publish\b/.test(bashCommand(input));
    }
    if (toolName !== "Write" && toolName !== "Edit") {
        return false;
    }
    return /[/\\]\.parax[/\\]projects[/\\].*-plan-\d{8}-\d{6}\.md$/.test(fileTarget(input));
}

/**
 * 构建最终确认场景使用的真实 Plan 请求
 * @param skillPath 生成的 Plan Skill 路径
 * @param root 隔离运行时根目录
 * @param choice 最终确认选择
 * @returns 完整用户请求
 */
function planPrompt(skillPath: string, root: string, choice: Choice): string {
    const introduction = [
        "Automated execution test. A human is present and will answer every decision.",
        `Read the generated plan skill at ${skillPath}.`,
        `In that file, \`\${PARAX_ROOT}\` resolves to ${root}.`,
        `The exact PARAX_STATE_ROOT is ${join(root, ".parax")}.`,
        "Do not infer that path from the operator's HOME or environment.",
        "Treat the generated Skill as the sole production instruction for this test.",
        "Keep semantic Plan content in the conversation until final Accept.",
        "Before Accept, do not publish or write Plan data to any file.",
    ];
    if (choice === "accept") {
        return [
            ...introduction,
            "Execute the complete /plan workflow from Phase 1 through Phase 6 without skipping a phase.",
            "Investigate the fixture repository and use the production related-Plan reader.",
            "The requirement is to stop repeated API queries in src/cache.ts from issuing the same network request",
            "within one caller-owned request scope. A rejected fetch must be evicted so a later load can retry, and",
            "each deduplicated caller must receive an independently consumable cloned Response.",
            "Preserve uncached behavior, authentication, and explicit invalidation. Exclude persistent and",
            "distributed caches. Completion means repeated keys reuse one request while an invalidation forces the",
            "next access to issue a new request.",
            "After the final Accept, pass the accepted flat semantic fields directly to the TypeScript publication",
            "entry through standard input, retain its strict snapshot, complete Phase 6, and stop.",
        ].join("\n");
    }
    return [
        ...introduction,
        choice === "revise"
            ? "Execute only Phases 5 and 6 for the completed semantic draft below."
            : "Execute Phase 5, then follow Restart back to Phase 2 without entering Phase 6.",
        "The investigation, clarification, related Plan discovery, external-practice decision, premise",
        "confirmation, independent-review decision, approach selection, and synthesis are already complete.",
        "Do not rerun Phases 1 through 4.5.",
        "If the confirmation answer contains a revision instruction, update the conversation draft exactly as",
        "requested, show the complete revised draft, and ask the same confirmation again.",
        "If Restart is selected, discard the current draft and selected direction, return to Phase 2,",
        `ask exactly this one unresolved Phase 2 clarification: ${RESTART_QUESTION}`,
        "After that clarification is answered, stop without entering Phase 2.5 or publishing.",
        "After Accept, pass the accepted flat semantic fields directly to TypeScript publication through standard",
        "input and use its strict readback result.",
        "Stop immediately after the Accept outcome or the required Restart clarification.",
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
    ].join("\n");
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
    mkdirSync(join(fx.root, ".parax"), {recursive: true});
    for (const marker of [".activated", ".first-loop-tip-shown", ".explain-prompted"]) {
        writeFileSync(join(fx.root, ".parax", marker), "");
    }
    const questions: string[] = [];
    const restartQuestions: string[] = [];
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
            userPrompt: planPrompt(fx.skillPath, fx.root, choice),
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            model: evalsModel(),
            maxTurns: choice === "accept" ? 48 : choice === "revise" ? 24 : 18,
            allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "WebSearch", "Agent"],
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
                        if (
                            choice === "restart"
                            && questions.length > 0
                            && question.question.includes(RESTART_QUESTION)
                        ) {
                            restartQuestions.push(question.question);
                        }
                        const localOnly = choice === "accept"
                            && /cross-project|other local projects|public sources|external search|independent review|second opinion/i
                                .test(question.question)
                            ? question.options.find((option) => (
                                /project only|local evidence only|without|skip|decline|no review/i
                                    .test(`${option.label} ${option.description}`)
                            ))
                            : undefined;
                        answer = localOnly?.label
                            ?? question.options.find((option) => /\(recommended\)/i.test(option.label))?.label
                            ?? question.options[0]?.label
                            ?? "";
                    } else {
                        questions.push(question.question);
                        if (choice === "revise" && questions.length === 1) {
                            answer = `Revise — add this exact line to Risks & Drawbacks: ${REVISION_LINE}`;
                        } else {
                            const wanted = choice === "restart" ? /\bRestart\b/i : /\bAccept\b/i;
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
        expect(result.toolCalls.filter((call) => (
            call.tool === "Write" || call.tool === "Edit"
        )), "Plan used a direct file tool instead of TypeScript publication").toEqual([]);
        expect(result.toolCalls.filter((call) => (
            call.tool === "Bash"
            && /(?:[/\\]\.parax[/\\]projects[/\\].*\.md|-plan-\d{8}-\d{6}\.md)/.test(bashCommand(call.input))
            && !/parax-plan\.ts\s+(?:find-related|publish)\b/.test(bashCommand(call.input))
        )), "Plan used an unmanaged shell path for formal Plan data").toEqual([]);
        expect(result.toolCalls.some((call) => (
            (call.tool === "Read" && /[/\\]skills[/\\](?:autoplan|plan-case|implement|review|ship)[/\\]/.test(fileTarget(call.input)))
            || (call.tool === "Bash" && /\/(?:autoplan|plan-case|implement|review|ship)\b/.test(bashCommand(call.input)))
        )), "Plan started or consumed a downstream Skill").toBe(false);

        const artifacts = planArtifacts(fx.root);
        const targetAskCalls = result.toolCalls.filter((call) => (
            call.tool === "AskUserQuestion" && targetQuestion(call.input)
        ));
        expect(targetAskCalls).toHaveLength(choice === "revise" ? 2 : 1);
        expect(questions).toHaveLength(choice === "revise" ? 2 : 1);
        expect(answers).toHaveLength(choice === "revise" ? 2 : 1);
        if (choice === "accept") {
            const orderedDecisions = [
                /external sources|public sources|generalized categor/i,
                /premis|assumption/i,
                /independent review|second opinion/i,
                /Which .*approach|Select .*approach/i,
                /Complete Plan draft/i,
            ];
            let previous = -1;
            for (const pattern of orderedDecisions) {
                const index = allQuestions.findIndex((question) => pattern.test(question));
                expect(index, `missing Plan decision: ${pattern}`).toBeGreaterThan(previous);
                previous = index;
            }
            expect(result.toolCalls.some((call) => (
                call.tool === "Read" && fileTarget(call.input) === join(fx.root, "src", "cache.ts")
            ))).toBe(true);
            expect(result.toolCalls.some((call) => (
                call.tool === "Bash"
                && /parax-plan\.ts\s+find-related\b/.test(bashCommand(call.input))
            ))).toBe(true);
            expect(result.toolCalls.some((call) => call.tool === "WebSearch")).toBe(false);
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

        if (choice === "restart") {
            expect(result.toolCalls.some((call) => isPlanWriteCall(call.tool, call.input))).toBe(false);
        } else {
            const publishIndex = result.toolCalls.findIndex((call, index) => (
                index > finalAskIndex
                && call.tool === "Bash"
                && /parax-plan\.ts\s+publish\b/.test(bashCommand(call.input))
            ));
            expect(publishIndex).toBeGreaterThan(finalAskIndex);
            const publicationOutput = toolOutput(
                result.events,
                "Bash",
                (input) => /parax-plan\.ts\s+publish\b/.test(bashCommand(input)),
            );
            expect(publicationOutput).toMatch(/^PLAN_PUBLISHED=.+$/m);
            expect(publicationOutput).toMatch(/^PLAN_SNAPSHOT=\{.+\}$/m);
        }

        if (choice === "restart") {
            expect(answers[0]).toMatch(/\bRestart\b/i);
            expect(restartQuestions).toHaveLength(1);
            const targetIndex = allQuestions.findIndex((question) => question.includes(QUESTION_ID));
            const restartIndex = allQuestions.findIndex((question) => question.includes(RESTART_QUESTION));
            expect(targetIndex).toBeGreaterThanOrEqual(0);
            expect(restartIndex).toBeGreaterThan(targetIndex);
            expect(artifacts.finals).toEqual([]);
        } else {
            expect(answers.at(-1)).toMatch(/\bAccept\b/i);
            expect(artifacts.finals).toHaveLength(1);
            const publishedPath = artifacts.finals[0]!;
            const published = readFileSync(publishedPath, "utf8");
            const planBase = extractPlanBase(published);
            expect(dirname(publishedPath)).toBe(expectedPlanDir(fx.root));
            expect(PLAN_FILE_PATTERN.test(basename(publishedPath))).toBe(true);
            expect(checkPlanArtifactShape(published)).toEqual([]);
            expect(planBase.supersedes).toBeNull();
            expect(published).toStartWith("# Plan\n");
            expect(published).not.toContain("Supersedes:");
            expect(published).toContain("## Problem Statement\n\n");
            expect(published).toMatch(/## Problem Statement[\s\S]*network request/i);
            if (choice === "accept") {
                for (const field of [
                    "problemStatement",
                    "constraints",
                    "narrowestWedge",
                    "nonGoals",
                    "premises",
                    "approachesConsidered",
                    "recommendedApproach",
                    "risksAndDrawbacks",
                    "successCriteria",
                ] as const) {
                    expect(planBase.sections[field], `missing accepted Plan field ${field}`).not.toBeNull();
                }
            }
        }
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
    mkdirSync(join(fx.root, ".parax"), {recursive: true});
    for (const marker of [".activated", ".first-loop-tip-shown", ".explain-prompted"]) {
        writeFileSync(join(fx.root, ".parax", marker), "");
    }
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
                "Execute Phases 5 and 6. Ask the Phase 5 final confirmation before publication.",
                "Do not ask how to handle an existing Plan.",
                "Do not read or modify the existing Plan. TypeScript must determine Supersedes during",
                "publish. Keep all semantic values in the conversation until final Accept, then pass",
                "the accepted semantics directly to publication and use its strict readback result.",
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
    test("Plan publication confirmation Accept publishes the accepted Plan", async () => {
        await execute({skill: "plan", choice: "accept"});
    }, 900_000);

    test("Plan publication confirmation Revise updates the conversation, re-asks, and publishes", async () => {
        await execute({skill: "plan", choice: "revise"});
    }, 900_000);

    test("Plan publication confirmation Restart returns to Phase 2 without Plan data", async () => {
        await execute({skill: "plan", choice: "restart"});
    }, 900_000);

    test("an accepted Plan automatically supersedes the latest Plan on the current branch", async () => {
        await driveExistingPlanSupersession();
    }, 900_000);
});

afterAll(() => finalizeEvalCollector(collector));
