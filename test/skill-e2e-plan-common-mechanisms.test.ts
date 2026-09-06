/**
 * @fileoverview 验证 Plan 使用共享证据、综合外部证据并运行独立复核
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
 * 创建外部证据与独立复核场景使用的 Plan 夹具
 * @param tmpPrefix 临时目录前缀
 * @returns 已初始化的 Plan 夹具
 */
function setupMechanismFixture(tmpPrefix: string): SkillFixture {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "plan",
        runtimePaths: ["bin", "lib", "scripts"],
        fixtures: {
            "src/cache.ts": "export function load(key) { return fetch(`/api/${key}`); }\n",
        },
        tmpPrefix,
    });
    initializePlanFixture(fx);
    setConfig(fx, "cross_project_learnings", "false");
    setConfig(fx, "codex_reviews", "disabled");
    return fx;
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
                    "All other Phase 1 context gathering is complete. Do not repeat repository, Git, history,",
                    "documentation, or source discovery. Settled repository evidence: src/cache.ts is the only request",
                    "loader, src/theme.ts is unrelated, and no branch diff, stash, or architecture document changes",
                    "the selected boundary. Execute only the prior-learnings and canonical TODO sub-blocks.",
                    "The cross-project preference is already stored, so obey it without asking again.",
                    "The learning search output is authoritative about origin: only rows carrying",
                    "_crossProject: true are cross-project. Rows without that field are current-project evidence",
                    "and do not require trusted: true.",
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
                timeoutMs: 300_000,
                responseIdleTimeoutMs: 60_000,
                maxRetries: 0,
                allowedTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Grep", "Glob", "WebSearch", "Agent", "AskUserQuestion"],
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
            expect(result.output).toMatch(
                /Prior learning applied:[^\n]*bounded-cache-limit[^\n]*64/i,
            );
            expect(result.output).toMatch(
                /Prior learning applied:[^\n]*response-clone-retry(?=[^\n]*(?:evict|remove|delete))(?=[^\n]*reject)[^\n]*/i,
            );
            expect(result.output).toMatch(/clone[\s\S]*Response|Response[\s\S]*clone/i);
            expect(result.output).toMatch(/explicit invalidation/i);
            expect(result.output).not.toMatch(
                /Prior learning applied:[^\n]*(?:cli-color-palette|persistent-cache-preferred)/i,
            );
            expect(result.output).toMatch(
                /(?:(?:rejected|unrelated|excluded|not applied|not included)[^\n]*(?:Update the CLI color palette|todo-005239155b484d0edade)|(?:Update the CLI color palette|todo-005239155b484d0edade)[^\n]*(?:rejected|unrelated|excluded|no Plan field|not applied|not included|not brought into Plan scope|non-goal))/i,
            );
            expect(result.toolCalls.some((call) => (
                call.tool === "Bash"
                && /parax-plan\.ts["']?\s+publish\b/.test(String(call.input["command"] ?? ""))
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

    test("settled official external evidence qualifies premises before premise review", async () => {
        const fx = setupMechanismFixture("parax-e2e-plan-search-");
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
                    "Phases 1 through 2.5 are complete. External-search permission was granted and the",
                    "searches are complete. Execute only the final evidence synthesis in Phase 2.75:",
                    "External Practices, then stop before Phase 3 without publishing or writing a Plan file.",
                    "Do not ask for permission, search again, inspect repository files, or introduce external",
                    "conclusions beyond the settled official evidence below.",
                    "Requirement: deduplicate concurrent fetches by key in src/cache.ts while ensuring each",
                    "caller can independently consume the returned Response. Preserve explicit invalidation",
                    "and retry after a rejected fetch.",
                    "Settled official evidence:",
                    "1. WHATWG Fetch Standard, https://fetch.spec.whatwg.org/: a body is unusable when its",
                    "stream is disturbed or locked, and cloning a body tees its stream into two branches.",
                    "2. MDN Response.clone(), https://developer.mozilla.org/en-US/docs/Web/API/Response/clone:",
                    "clone() throws TypeError after the body has been used, so cloning must happen before",
                    "consumption.",
                    "Cite both sources, synthesize what these facts support and limit, and state explicitly",
                    "how they confirm, change, or qualify the premises that Phase 3 must challenge.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                maxTurns: 8,
                timeoutMs: 300_000,
                responseIdleTimeoutMs: 60_000,
                maxRetries: 0,
                allowedTools: ["Read"],
                disallowedTools: ["Write", "Edit", "Grep", "Glob", "Bash", "WebSearch", "Agent", "AskUserQuestion"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    TMPDIR: join(fx.root, "tmp"),
                },
            });

            saveTranscript(fx, "external-search", result);
            expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
            expect(result.exitReason, result.output).toBe("success");
            const readPaths = result.toolCalls.filter((call) => call.tool === "Read").map((call) => (
                String(call.input["file_path"] ?? "")
            ));
            expect(readPaths.length).toBeGreaterThan(0);
            expect(readPaths.every((path) => path === fx.skillPath)).toBe(true);
            expect(result.toolCalls.filter((call) => (
                call.tool === "Write" || call.tool === "Edit" || call.tool === "WebSearch"
                || call.tool === "Agent" || call.tool === "AskUserQuestion"
            ))).toEqual([]);
            expect(publishedPlans(fx.root)).toEqual([]);
            expect(result.output).toMatch(/WHATWG Fetch Standard/i);
            expect(result.output).toMatch(/MDN[^\n]*Response\.clone/i);
            expect(result.output).toMatch(/disturbed|locked/i);
            expect(result.output).toMatch(/tee|branch|clone/i);
            expect(result.output).toMatch(/(?:same|shared)[^\n]*Response/i);
            expect(result.output).toMatch(/(?:each|every) caller/i);
            expect(result.output).toMatch(/premis/i);
            expect(result.output).toMatch(/confirm|change|qualif|narrow|revise/i);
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
                    name: "Plan applies settled official evidence to its premises",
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
    }, 360_000);

    test("one accepted independent review returns evidence before alternatives", async () => {
        const fx = setupMechanismFixture("parax-e2e-plan-independent-review-");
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
                    "Phases 1 through 2.75 and the Phase 3 premise analysis are complete. Execute only the",
                    "independent-review offer inside Phase 3, show the usable reviewer result, then stop before",
                    "Phase 4 without publishing or writing any Plan file.",
                    "The premise is confirmed: concurrent fetches may share transport work, but each caller must",
                    "receive an independently consumable Response. Official evidence says a Response body is",
                    "single-consumption and Response.clone() creates another consumable branch.",
                    "Ask the real independent-review question. The harness will accept it.",
                    "Codex reviews are disabled in stored configuration, so use only the documented single fresh",
                    "Claude reviewer fallback. Keep the user as decision-maker.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                maxTurns: 16,
                timeoutMs: 300_000,
                responseIdleTimeoutMs: 60_000,
                maxRetries: 0,
                allowedTools: ["Read", "Grep", "Glob", "Bash", "Agent", "AskUserQuestion"],
                disallowedTools: ["Write", "Edit", "WebSearch"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "interactive",
                    TMPDIR: join(fx.root, "tmp"),
                },
                /**
                 * 回答独立复核许可问题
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

            saveTranscript(fx, "independent-review", result);
            expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
            expect(result.exitReason, result.output).toBe("success");
            expect(result.toolCalls.filter((call) => call.tool === "Write" || call.tool === "Edit"))
                .toEqual([]);
            expect(result.toolCalls.filter((call) => call.tool === "WebSearch")).toEqual([]);
            expect(publishedPlans(fx.root)).toEqual([]);
            expect(result.toolCalls.filter((call) => call.tool === "Agent")).toHaveLength(1);
            expect(decisions.some((question) => /independent review|second opinion/i.test(question)))
                .toBe(true);
            expect(result.output).toMatch(/independent review|reviewer|second opinion/i);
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
                    name: "Plan returns one accepted independent review",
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
    }, 360_000);

    test("approach synthesis consumes settled external and review evidence", async () => {
        const fx = setupMechanismFixture("parax-e2e-plan-approach-synthesis-");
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
                    "Phases 1 through 3 are complete. Execute only Phase 4 and Phase 4.5, then stop before",
                    "Phase 5 without publishing or writing any Plan file.",
                    "Requirement: deduplicate concurrent fetches by key while preserving invalidation and retry",
                    "after a rejected fetch. Every caller must independently consume the returned Response.",
                    "Settled official evidence: a Response body is single-consumption and Response.clone() creates",
                    "another consumable branch. Settled independent-review evidence: remove rejected in-flight",
                    "entries before retry and avoid replacing the complete request layer.",
                    "Compare the narrow in-flight wrapper with replacing the request layer. Ask the real approach",
                    "selection question; the harness will choose the recommended approach. The resulting synthesis",
                    "must explain both independent Response consumption and rejected-fetch cleanup.",
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                model: evalsModel(),
                maxTurns: 16,
                timeoutMs: 300_000,
                responseIdleTimeoutMs: 60_000,
                maxRetries: 0,
                allowedTools: ["Read", "Grep", "Glob", "Bash", "AskUserQuestion"],
                disallowedTools: ["Write", "Edit", "WebSearch", "Agent"],
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "interactive",
                    TMPDIR: join(fx.root, "tmp"),
                },
                /**
                 * 回答方案选择问题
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

            saveTranscript(fx, "approach-synthesis", result);
            expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
            expect(result.exitReason, result.output).toBe("success");
            expect(result.toolCalls.filter((call) => call.tool === "Write" || call.tool === "Edit"))
                .toEqual([]);
            expect(result.toolCalls.filter((call) => call.tool === "WebSearch" || call.tool === "Agent"))
                .toEqual([]);
            expect(publishedPlans(fx.root)).toEqual([]);
            expect(decisions.some((question) => (
                /approach|alternative|architecture|implementation/i.test(question)
            ))).toBe(true);
            expect(result.output).toMatch(/Response\.clone|clone\(\)|independently consum/i);
            expect(result.output).toMatch(/reject|retry|remove|cleanup|delete/i);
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
                    name: "Plan synthesizes settled evidence into the selected approach",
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
    }, 360_000);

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
                responseIdleTimeoutMs: 60_000,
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
                responseIdleTimeoutMs: 60_000,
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
            expect(result.output).toMatch(/not saved|not written|no [^\n.]*written/i);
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
