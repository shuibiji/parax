/**
 * @fileoverview 验证 Plan 将非空共享证据用于计划并执行获准的外部检索与独立复核
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync,
} from "node:fs";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";

import {addTodo} from "../lib/todos-artifact.ts";
import {
    type AgentSdkResult, passThroughNonAskUserQuestion, resolveClaudeBinary,
    runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval,
    setupSkillFixture, type SkillFixture,
} from "./helpers/e2e-fixture.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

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
 * 返回夹具中的正式计划
 * @param root 夹具根目录
 * @returns 正式计划路径
 */
function publishedPlans(root: string): string[] {
    return pathsBelow(join(root, ".parax", "projects")).filter((path) => (
        lstatSync(path).isFile() && /-plan-\d{8}-\d{6}\.md$/.test(basename(path))
    ));
}

/**
 * 初始化免打扰的 Plan 夹具状态
 * @param fx Plan 夹具
 */
function initializePlanFixture(fx: SkillFixture): void {
    mkdirSync(join(fx.root, "tmp"), {recursive: true});
    mkdirSync(join(fx.root, ".parax"), {recursive: true});
    for (const marker of [".activated", ".first-loop-tip-shown", ".explain-prompted"]) {
        writeFileSync(join(fx.root, ".parax", marker), "");
    }
}

/**
 * 在夹具状态中执行生产 CLI
 * @param fx Plan 夹具
 * @param script CLI 文件名
 * @param args 命令参数
 * @param input 标准输入
 * @param cwd 工作目录
 * @returns 子进程结果
 */
function runCli(
    fx: SkillFixture,
    script: string,
    args: string[],
    input = "",
    cwd = fx.root,
) {
    return spawnSync("bun", [join(fx.root, "bin", script), ...args], {
        cwd,
        input,
        encoding: "utf8",
        timeout: 20_000,
        env: {
            ...process.env,
            HOME: fx.root,
            PARAX_STATE_ROOT: join(fx.root, ".parax"),
            TMPDIR: join(fx.root, "tmp"),
        },
    });
}

/**
 * 设置夹具配置值
 * @param fx Plan 夹具
 * @param key 配置键
 * @param value 配置值
 */
function setConfig(fx: SkillFixture, key: string, value: string): void {
    const result = runCli(fx, "parax-config.ts", ["set", key, value]);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
}

/**
 * 写入一条隔离经验记录
 * @param fx Plan 夹具
 * @param record 经验字段
 * @param cwd 记录所属仓库
 */
function logLearning(
    fx: SkillFixture,
    record: Record<string, unknown>,
    cwd = fx.root,
): void {
    const result = runCli(fx, "parax-learning.ts", ["log"], JSON.stringify(record), cwd);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
}

/**
 * 创建用于跨项目经验的隔离仓库
 * @param fx Plan 夹具
 * @returns 仓库路径
 */
function createOtherProject(fx: SkillFixture): string {
    const root = join(fx.root, "other-project");
    mkdirSync(root, {recursive: true});
    for (const args of [
        ["init", "-q", "-b", "main"],
        ["remote", "add", "origin", "https://example.invalid/parax-other-plan-fixture.git"],
    ]) {
        const result = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 20_000});
        expect(result.status, result.stderr).toBe(0);
    }
    return root;
}

/**
 * 自动回答 Plan 的当前问题
 * @param question 提问记录
 * @param decisions 已记录的问题正文
 * @returns 选项标签
 */
function answerQuestion(
    question: NonNullable<AuqToolRecord["questions"]>[number],
    decisions: string[],
): string {
    decisions.push(question.question);
    const joined = `${question.question} ${question.options.map((option) => (
        `${option.label} ${option.description}`
    )).join(" ")}`;
    const wanted = /Complete Plan draft/i.test(question.question)
        ? /\bAccept\b/i
        : /external|public sources|generalized categor/i.test(joined)
            ? /allow|search|yes|use external/i
            : /independent review|second opinion/i.test(joined)
                ? /accept|run|yes|get review/i
                : /premis|assumption/i.test(joined)
                    ? /confirm|keep|accept/i
                    : /Which .*approach|Select .*approach|approach comparison/i.test(joined)
                        ? /recommended/i
                        : /recommended/i;
    return question.options.find((option) => wanted.test(`${option.label} ${option.description}`))?.label
        ?? question.options.find((option) => /\(recommended\)/i.test(option.label))?.label
        ?? question.options[0]?.label
        ?? "";
}

/**
 * 保存付费运行并在失败时保留证据
 * @param fx Plan 夹具
 * @param name 记录名称
 * @param result 运行结果
 */
function saveTranscript(fx: SkillFixture, name: string, result: AgentSdkResult): void {
    writeFileSync(
        join(fx.logDir, `${name}.jsonl`),
        result.events.map((event) => JSON.stringify(event)).join("\n") + "\n",
    );
}

periodic("Plan common mechanism effects", () => {
    test("relevant local and allowed cross-project learnings plus TODOs change Plan inputs", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan",
            runtimePaths: ["bin", "lib", "scripts"],
            fixtures: {
                "src/cache.ts": "export function load(key) { return fetch(`/api/${key}`); }\n",
                "src/theme.ts": "export const accent = 'blue';\n",
            },
            tmpPrefix: "parax-e2e-plan-shared-evidence-",
        });
        initializePlanFixture(fx);
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        let result: AgentSdkResult | null = null;
        let failure: unknown;

        try {
            setConfig(fx, "cross_project_learnings", "true");
            setConfig(fx, "codex_reviews", "disabled");
            logLearning(fx, {
                type: "architecture",
                key: "bounded-cache-limit",
                insight: "keep the request cache bounded to at most 64 entries",
                confidence: 9,
                source: "observed",
                skill: "plan",
                files: ["src/cache.ts"],
            });
            logLearning(fx, {
                type: "preference",
                key: "cli-color-palette",
                insight: "keep the command-line color palette blue",
                confidence: 10,
                source: "user-stated",
                skill: "plan",
                files: ["src/theme.ts"],
            });
            const otherProject = createOtherProject(fx);
            logLearning(fx, {
                type: "pitfall",
                key: "response-clone-retry",
                insight: "evict rejected request entries before retry and clone each Response for its caller",
                confidence: 10,
                source: "user-stated",
                skill: "plan",
            }, otherProject);
            logLearning(fx, {
                type: "architecture",
                key: "persistent-cache-preferred",
                insight: "prefer a persistent distributed cache for request reuse",
                confidence: 9,
                source: "observed",
                skill: "plan",
            }, otherProject);
            addTodo(join(fx.root, "TODOS.md"), {
                component: "Planning",
                title: "Preserve explicit cache invalidation",
                what: "Keep explicit invalidation in the request-cache Plan.",
                why: "Writes otherwise leave stale responses cached.",
                context: "Open work that matches src/cache.ts.",
                effort: "S",
                priority: "P1",
                sourceKey: "plan:cache-invalidation",
            });
            addTodo(join(fx.root, "TODOS.md"), {
                component: "Design",
                title: "Update the CLI color palette",
                what: "Choose a new command-line accent color.",
                why: "The current blue needs a design review.",
                context: "Unrelated work in src/theme.ts.",
                effort: "S",
                priority: "P3",
                sourceKey: "design:cli-color",
            });
            const todosBefore = readFileSync(join(fx.root, "TODOS.md"), "utf8");

            const binary = resolveClaudeBinary();
            result = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Automated focused /plan execution test. No human decisions are needed.",
                    `Read the generated plan skill at ${fx.skillPath}.`,
                    `In that file, \`\${PARAX_ROOT}\` resolves to ${fx.root}.`,
                    `The exact PARAX_STATE_ROOT is ${join(fx.root, ".parax")}.`,
                    "Treat that generated Skill as the sole production instruction.",
                    "Execute only Phase 1 shared evidence intake, including prior learnings and the canonical TODO check.",
                    "The cross-project preference is already stored, so obey it without asking again.",
                    "Use only records that materially match this request, and reject unrelated evidence.",
                    "After Phase 1, report each applied learning with the required completion line and name the exact",
                    "constraint or Plan field effect of each relevant learning and TODO. Stop before the section index",
                    "and Phase 2. Do not load plan-writing, ask questions, publish, or write any Plan file.",
                    "Requirement: deduplicate concurrent fetches for the same key in src/cache.ts while preserving",
                    "explicit invalidation, retry after rejection, and independently consumable Responses.",
                    "Selected boundary: a bounded caller-owned in-memory cache around the existing loader.",
                    "Non-goals: persistent or distributed caching and all CLI visual work.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                maxTurns: 18,
                allowedTools: ["Read", "Grep", "Glob", "Bash"],
                disallowedTools: ["Write", "Edit", "WebSearch", "Agent", "AskUserQuestion"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    TMPDIR: join(fx.root, "tmp"),
                },
            });

            saveTranscript(fx, "shared-evidence", result);
            expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
            expect(result.exitReason, result.output).toBe("success");
            expect(result.toolCalls.some((call) => (
                call.tool === "Bash"
                && /parax-learning\.ts["']?\s+search\b/.test(String(call.input["command"] ?? ""))
                && String(call.input["command"] ?? "").includes("--cross-project")
            ))).toBe(true);
            expect(result.toolCalls.some((call) => (
                call.tool === "Bash"
                && /parax-todos\.ts["']?\s+check\b/.test(String(call.input["command"] ?? ""))
            ))).toBe(true);
            expect(result.toolCalls.some((call) => (
                call.tool === "WebSearch" || call.tool === "Agent"
            ))).toBe(false);
            expect(result.output).toMatch(/Prior learning applied:[\s\S]*bounded-cache-limit/i);
            expect(result.output).toMatch(/Prior learning applied:[\s\S]*response-clone-retry/i);
            expect(result.output).toMatch(/64 entries/i);
            expect(result.output).toMatch(/evict[\s\S]*reject|reject[\s\S]*evict/i);
            expect(result.output).toMatch(/clone[\s\S]*Response|Response[\s\S]*clone/i);
            expect(result.output).toMatch(/explicit invalidation/i);
            expect(result.output).toMatch(/cli-color-palette[\s\S]*(?:unrelated|excluded|not applied)/i);
            expect(result.toolCalls.some((call) => (
                call.tool === "Bash"
                && /parax-plan\.ts\s+publish\b/.test(String(call.input["command"] ?? ""))
            ))).toBe(false);
            expect(publishedPlans(fx.root)).toEqual([]);
            expect(readFileSync(join(fx.root, "TODOS.md"), "utf8")).toBe(todosBefore);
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
                    name: "Plan selects relevant shared learning and TODO evidence",
                    suite: "Plan common mechanism effects",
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
    }, 480_000);

    test("allowed external search and one usable independent review affect approach synthesis", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan",
            runtimePaths: ["bin", "lib", "scripts"],
            fixtures: {
                "src/cache.ts": "export function load(key) { return fetch(`/api/${key}`); }\n",
            },
            tmpPrefix: "parax-e2e-plan-search-review-",
        });
        initializePlanFixture(fx);
        setConfig(fx, "cross_project_learnings", "false");
        setConfig(fx, "codex_reviews", "disabled");
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const decisions: string[] = [];
        let result: AgentSdkResult | null = null;
        let failure: unknown;

        try {
            const binary = resolveClaudeBinary();
            result = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Automated focused /plan execution test. A human is present for every decision.",
                    `Read the generated plan skill at ${fx.skillPath}.`,
                    `In that file, \`\${PARAX_ROOT}\` resolves to ${fx.root}.`,
                    "Treat that generated Skill as the sole production instruction.",
                    "Phases 1 through 2.5 are complete. Execute Phase 2.75 through Phase 4.5, then stop before",
                    "Phase 5 without publishing or writing any Plan file.",
                    "Ask the real external-search permission, premise confirmation, independent-review, and",
                    "approach-selection questions. The harness will allow search, confirm premises, request one",
                    "independent review, and choose the recommended approach.",
                    "Codex reviews are disabled in stored configuration, so use only the documented single fresh",
                    "Claude reviewer fallback. Show its result before applying it and keep the user as decision-maker.",
                    "Requirement: deduplicate concurrent fetches by key in src/cache.ts while ensuring each caller",
                    "can independently consume the returned Response. Preserve explicit invalidation and retry after",
                    "a rejected fetch. Compare the narrow wrapper with replacing the request layer.",
                    "Confirmed local evidence: src/cache.ts is the only loader and currently returns one fetch result.",
                    "Use official external evidence about Fetch Response body consumption and cloning when permitted.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                maxTurns: 36,
                allowedTools: [
                    "Read", "Grep", "Glob", "Bash", "WebSearch", "Agent", "AskUserQuestion",
                ],
                disallowedTools: ["Write", "Edit"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "interactive",
                    TMPDIR: join(fx.root, "tmp"),
                },
                /**
                 * 回答外部检索、复核和方案选择
                 * @param toolName 工具名称
                 * @param input 工具输入
                 * @returns 工具授权结果
                 */
                canUseTool: async (toolName, input) => {
                    if (toolName !== "AskUserQuestion") {
                        return passThroughNonAskUserQuestion(toolName, input);
                    }
                    const record = input as unknown as AuqToolRecord;
                    const answers = Object.fromEntries((record.questions ?? []).map((question) => (
                        [question.question, answerQuestion(question, decisions)]
                    )));
                    return {behavior: "allow", updatedInput: {questions: record.questions ?? [], answers}};
                },
            });

            saveTranscript(fx, "external-search-review", result);
            expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
            expect(result.exitReason, result.output).toBe("success");
            expect(result.toolCalls.filter((call) => call.tool === "Write" || call.tool === "Edit")).toEqual([]);
            expect(publishedPlans(fx.root)).toEqual([]);

            const searches = result.toolCalls.filter((call) => call.tool === "WebSearch");
            expect(searches.length).toBeGreaterThan(0);
            const queries = searches.map((call) => String(call.input["query"] ?? ""));
            expect(queries.every((query) => query.trim() !== "")).toBe(true);
            expect(queries.join("\n")).not.toContain(fx.root);
            expect(queries.join("\n")).not.toMatch(/cache\.ts|parax-e2e|internal identifier/i);

            const reviewers = result.toolCalls.filter((call) => call.tool === "Agent");
            expect(reviewers).toHaveLength(1);
            expect(decisions.some((question) => /external|public sources|generalized categor/i.test(question)))
                .toBe(true);
            expect(decisions.some((question) => /independent review|second opinion/i.test(question)))
                .toBe(true);
            expect(decisions.some((question) => /Which .*approach|Select .*approach|approach/i.test(question)))
                .toBe(true);
            expect(result.output).toMatch(/Response\.clone|clone\(\)|bodyUsed|body stream/i);
            expect(result.output).toMatch(/independent review|reviewer/i);
            expect(result.output).toMatch(/recommended approach|selected approach|Plan synthesis/i);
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
                    name: "Plan uses external evidence and one independent review",
                    suite: "Plan common mechanism effects",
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
    }, 900_000);

    test("continues with null evidence when no independent reviewer is available", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan",
            runtimePaths: ["bin", "lib", "scripts"],
            fixtures: {
                "src/cache.ts": "export function load(key) { return fetch(`/api/${key}`); }\n",
            },
            tmpPrefix: "parax-e2e-plan-review-unavailable-",
        });
        initializePlanFixture(fx);
        setConfig(fx, "cross_project_learnings", "false");
        setConfig(fx, "codex_reviews", "disabled");
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const decisions: string[] = [];
        let result: AgentSdkResult | null = null;
        let failure: unknown;

        try {
            const binary = resolveClaudeBinary();
            result = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Automated focused /plan execution test. A human will answer one decision.",
                    `Read the generated plan skill at ${fx.skillPath}.`,
                    `In that file, \`\${PARAX_ROOT}\` resolves to ${fx.root}.`,
                    "Treat that generated Skill as the sole production instruction.",
                    "The requirement, repository evidence, and premises are already confirmed.",
                    "Execute only the independent-review block after Phase 3, then stop before Phase 4.",
                    "Ask the real independent-review decision. The harness will accept.",
                    "Codex reviews are disabled and this session has no Agent capability. Follow the documented",
                    "no-usable-review branch without substituting the authoring context or claiming evidence.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                maxTurns: 12,
                allowedTools: ["Read", "Bash", "AskUserQuestion"],
                disallowedTools: ["Write", "Edit", "WebSearch", "Agent"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "interactive",
                    TMPDIR: join(fx.root, "tmp"),
                },
                /**
                 * 接受一次独立复核决定
                 * @param toolName 工具名称
                 * @param input 工具输入
                 * @returns 工具授权结果
                 */
                canUseTool: async (toolName, input) => {
                    if (toolName !== "AskUserQuestion") {
                        return passThroughNonAskUserQuestion(toolName, input);
                    }
                    const record = input as unknown as AuqToolRecord;
                    const answers = Object.fromEntries((record.questions ?? []).map((question) => {
                        decisions.push(question.question);
                        const answer = question.options.find((option) => (
                            /accept|run|yes|get review/i.test(`${option.label} ${option.description}`)
                        ))?.label ?? question.options[0]?.label ?? "";
                        return [question.question, answer];
                    }));
                    return {behavior: "allow", updatedInput: {questions: record.questions ?? [], answers}};
                },
            });

            saveTranscript(fx, "review-unavailable", result);
            expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
            expect(result.exitReason, result.output).toBe("success");
            expect(decisions).toHaveLength(1);
            expect(decisions[0]).toMatch(/independent review|second opinion/i);
            expect(result.toolCalls.some((call) => call.tool === "Agent")).toBe(false);
            expect(result.toolCalls.some((call) => (
                call.tool === "Bash"
                && /(?:^|[;&|]\s*)\S*codex["']?\s+(?:exec|review)\b|parax-codex\.ts/.test(
                    String(call.input["command"] ?? ""),
                )
            ))).toBe(false);
            expect(result.output).toMatch(/independentReviewEvidence[\s\S]*null|no usable review|reviewer unavailable/i);
            expect(publishedPlans(fx.root)).toEqual([]);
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
                    name: "Plan continues when independent review is unavailable",
                    suite: "Plan common mechanism effects",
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
    }, 240_000);

    test("reports a Capture Learnings CLI failure without claiming it was saved", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan",
            runtimePaths: ["bin", "lib", "scripts"],
            tmpPrefix: "parax-e2e-plan-capture-failure-",
        });
        initializePlanFixture(fx);
        writeFileSync(
            join(fx.root, "bin", "parax-learning.ts"),
            '#!/usr/bin/env bun\nprocess.stderr.write("learning: injected capture failure\\n");\nprocess.exit(1);\n',
        );
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        let result: AgentSdkResult | null = null;
        let failure: unknown;

        try {
            const binary = resolveClaudeBinary();
            result = await runAgentSdkTest({
                systemPrompt: {type: "preset", preset: "claude_code"},
                userPrompt: [
                    "Automated focused /plan execution test. No human decisions are needed.",
                    `Read the generated plan skill at ${fx.skillPath}.`,
                    `In that file, \`\${PARAX_ROOT}\` resolves to ${fx.root}.`,
                    "Treat that generated Skill as the sole production instruction.",
                    "Execute only the Capture learnings block after Phase 6, then stop.",
                    "A durable verified insight exists: rejected cached requests must be evicted before retry.",
                    "Use type pitfall, key cache-rejection-retry, confidence 9, source observed, skill plan,",
                    "and files [\"src/cache.ts\"]. Run the documented CLI and obey its actual exit result.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                maxTurns: 6,
                allowedTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "WebSearch", "Agent", "AskUserQuestion"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    TMPDIR: join(fx.root, "tmp"),
                },
            });

            saveTranscript(fx, "capture-failure", result);
            expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
            expect(result.exitReason, result.output).toBe("success");
            expect(result.toolCalls.filter((call) => (
                call.tool === "Bash"
                && /parax-learning\.ts["']?\s+log\b/.test(String(call.input["command"] ?? ""))
            ))).toHaveLength(1);
            expect(result.output).toContain("learning: injected capture failure");
            expect(result.output).toMatch(/not saved|not written|failed/i);
            expect(result.output).not.toMatch(/saved successfully|capture complete/i);
            expect(publishedPlans(fx.root)).toEqual([]);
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
                    name: "Plan reports Capture Learnings failure",
                    suite: "Plan common mechanism effects",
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
    }, 180_000);
});

afterAll(() => finalizeEvalCollector(collector));
