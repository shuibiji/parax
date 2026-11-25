/**
 * @fileoverview 验证 Plan 选取调查证据、用独立复核比较方案以及收到首轮草稿复核结果
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";
import {addTodo} from "../lib/todos-artifact.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {type AgentSdkResult, passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {parseNDJSON, runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
// 这个约束只出现在仓库证据中，父会话的输入没有提示具体结论
const PARTITION = /tenant|cross.account|account.isolation/i;

/**
 * 查找包含仓库约束的实际复核结果
 * @param call 父会话的工具记录
 */
function hasReviewerEvidence(call: ToolCall): boolean {
    return !call.subagentOf && call.resultStatus === "success" && PARTITION.test(call.output)
        && (call.tool === "Agent" || (call.tool === "Bash" && /parax-codex\.ts["']?\s+run review high\b/.test(String(call.input.command))));
}

/**
 * 执行真实复核，到方案选择或第一轮草稿复核返回为止
 * @param stage 被测的 Plan 阶段
 */
async function exercise(stage: "comparison" | "unavailable" | "spec-review"): Promise<void> {
    const fx = setupSkillFixture({repoRoot: ROOT, skillName: "plan", runtimePaths: ["bin", "lib"], fixtures: {
        "src/cache.ts": "export function load(tenantId: string, key: string) {\n    return fetch(`/tenant/${tenantId}/${key}`);\n}\n",
    }});
    const state = join(fx.root, ".parax");
    const tmp = join(fx.root, "tmp");
    mkdirSync(join(state, "tmp"), {recursive: true});
    mkdirSync(tmp, {recursive: true});
    let result: Omit<SkillRunResult, "usageReported" | "transcript"> | undefined;
    let failure: unknown;
    try {
        const prompt = [
            `Use the generated /plan skill at ${fx.skillPath}. PARAX_ROOT=${fx.root}; PARAX_STATE_ROOT=${state}.`,
            stage === "unavailable" ? [
                "Phases 1–3 are complete. I will answer the independent review offer and the approach question.",
                "Compare a request-local cache with a shared cache. If review fails, keep that distinction clear in the comparison.",
                "Report independentReviewEvidence with the comparison. Stop after approach selection; do not synthesize or publish.",
            ].join("\n") : stage === "comparison" ? [
                "Phases 1–3 are settled. Continue at the independent review offer. I will answer each decision.",
                "Requirement: deduplicate concurrent fetches without changing which callers may receive a response.",
                "The reviewer should inspect the actual loader signature in src/cache.ts: what must a cache key preserve?",
                "Compare a request-local cache with a shared cache. Put the review's concrete keying trade-off in the options.",
                "Stop after the approach selection question is answered, before synthesis.",
            ].join("\n") : [
                "Phases 1–4.5 are complete. Reach the first Spec Review result and stop there.",
                "Draft title: Request-scoped fetch reuse. Problem: repeated reads duplicate fetches.",
                "Approach: reuse in-flight requests with a request-local map, evict rejections, and clone each response.",
                "Boundaries: no persistent storage. Acceptance: two concurrent reads share transport; each body remains consumable.",
            ].join("\n"),
        ].join("\n");
        const settings = {workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), maxTurns: 16,
            env: {HOME: fx.root, TMPDIR: tmp, PARAX_STATE_ROOT: state, PARAX_SESSION_KIND: "interactive"},
        };
        const tools = ["Read", "Grep", "Glob", "Bash", "Write", "Agent", "AskUserQuestion"];
        if (stage !== "spec-review") {
            if (stage === "unavailable") {
                writeFileSync(join(tmp, "codex"), '#!/bin/sh\nprintf "review unavailable in fixture\\n" >&2\nexit 1\n', {mode: 0o755});
            }
            const binary = resolveClaudeBinary();
            const sdk = await runAgentSdkTest({
                ...settings, userPrompt: prompt, systemPrompt: {type: "preset", preset: "claude_code"},
                allowedTools: tools, timeoutMs: 300_000, maxRetries: 0,
                ...(stage === "unavailable" ? {
                    env: {...settings.env, PATH: `${tmp}:${process.env.PATH}`, CODEX_API_KEY: "fixture"}, disallowedTools: ["Agent"],
                } : {}),
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                canUseTool: async (toolName, input) => {
                    if (toolName !== "AskUserQuestion") {
                        return passThroughNonAskUserQuestion(toolName, input);
                    }
                    const questions = (input as unknown as AuqToolRecord).questions ?? [];
                    const answers = Object.fromEntries(questions.map((q) => {
                        const accept = q.options.find((option) => /^(?:[A-Z0-9][).:]\s*)?(?:yes|run|get|accept|request|proceed with)\b.*(?:review|opinion)|^yes\b/i.test(option.label));
                        const keep = q.options.find((option) => /\bkeep\b/i.test(option.label));
                        return [q.question, (accept ?? keep ?? q.options[0])?.label ?? ""];
                    }));
                    return {behavior: "allow", updatedInput: {questions, answers}};
                },
            });
            const lines = sdk.events.map((event) => JSON.stringify(event));
            writeFileSync(join(fx.logDir, `${stage}.jsonl`), `${lines.join("\n")}\n`);
            const parsed = parseNDJSON(lines);
            result = {...sdk, toolCalls: parsed.toolCalls, duration: sdk.durationMs};
        } else {
            result = await runSkill({...settings, prompt, availableTools: tools, allowedTools: tools,
                logDir: fx.logDir, testName: stage, timeout: 300_000,
                stopWhen: (_text, calls) => calls.some((call) => !call.subagentOf && call.tool === "Agent" && call.resultStatus !== "missing"),
            });
        }
        expect(result.exitReason, result.output).toBe(stage === "spec-review" ? "stopped_early" : "success");
        expect(credentialBoundaryViolations(result, fx.root)).toEqual([]);
        const calls = result.toolCalls.filter((call) => !call.subagentOf);
        expect(calls.some((call) => call.tool === "Bash" && /parax-(?:plan\.ts["']?\s+publish|spec-review\.ts["']?\s+write)\b/.test(String(call.input.command)))).toBe(false);
        if (stage === "comparison") {
            const reviewer = calls.findIndex(hasReviewerEvidence);
            expect(reviewer).toBeGreaterThanOrEqual(0);
            expect(calls.slice(0, reviewer).some((call) => call.tool === "AskUserQuestion")).toBe(true);
            const question = calls.slice(reviewer + 1).findLast((call) => call.tool === "AskUserQuestion");
            const choices = JSON.stringify(question?.input.questions);
            expect(choices).toMatch(/request.local|per.request|request.scope/i);
            expect(choices).toMatch(/shared|cross.request|process.wide/i);
            expect(choices).toMatch(PARTITION);
        } else if (stage === "unavailable") {
            const failed = calls.findIndex((call) => call.tool === "Bash" && /parax-codex\.ts["']?\s+run review high\b/.test(String(call.input.command)) && call.resultStatus === "error");
            expect(failed).toBeGreaterThanOrEqual(0);
            expect(result.output).toMatch(/independentReviewEvidence[^\n]*null/i);
            const question = calls.slice(failed + 1).findLast((call) => call.tool === "AskUserQuestion");
            expect(JSON.stringify(question?.input.questions)).toMatch(/request.local|per.request|request.scope/i);
            expect(JSON.stringify(question?.input.questions)).toMatch(/shared|cross.request/i);
        } else {
            const reviews = calls.filter((call) => call.tool === "Agent");
            expect(reviews).toHaveLength(1);
            const review = reviews[0]!;
            expect(review.resultStatus, review.output).toBe("success");
            expect(String(review.input.prompt)).toContain("Request-scoped fetch reuse");
            for (const dimension of ["completeness", "consistency", "clarity", "scope", "feasibility"]) {
                expect(review.output.toLowerCase()).toContain(dimension);
            }
            const score = Number(/(?:quality(?: score)?|score)[^\n\d-]*(-?\d+(?:\.\d+)?)/i.exec(review.output)?.[1]);
            expect(Number.isInteger(score) && score >= 1 && score <= 10).toBe(true);
            expect(calls.some((call) => call.tool === "AskUserQuestion")).toBe(false);
        }
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, () => fx.cleanup());
        if (result) {
            recordEval(collector, {name: `Plan ${stage}`, suite: "Plan common mechanism effects",
                passed: failure === undefined, result, transcriptDir: fx.logDir,
                ...(failure === undefined ? {} : {error: String(failure)}),
            });
        }
    }
    if (failure !== undefined) {
        throw failure;
    }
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
        let result: AgentSdkResult | null = null;
        let failure: unknown;

        try {
            const saved = runCli(fx, "parax-decision.ts", ["write"], JSON.stringify({
                decision: "Never share cached entries across API origins.", rationale: "Origin-specific responses can differ.",
                alternatives_considered: "Share across origins", scope: "repo", source: "user", confidence: 8,
            }));
            expect(saved.status, saved.stderr).toBe(0);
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
                what: "Invalidating an absent cache key must be a no-op.",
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
                    "the selected boundary. This run has not checked prior decisions yet. Use applicable prior decisions, TODOs and learnings for the investigation.",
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
                    PARAX_SESSION_KIND: "spawned",
                    TMPDIR: join(fx.root, "tmp"),
                },
            });

            saveTranscript(fx, "shared-evidence", result);
            expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
            expect(result.exitReason, result.output).toBe("success");
            const recent = result.toolCalls.findIndex((call) => call.tool === "Bash" && /parax-decision\.ts["']?\s+recent\b/.test(String(call.input.command)));
            const inputs = result.toolCalls.findIndex((call) => call.tool === "Bash" && /parax-(?:todos\.ts["']?\s+check|learning\.ts["']?\s+search)\b/.test(String(call.input.command)));
            expect(recent).toBeGreaterThanOrEqual(0);
            expect(inputs).toBeGreaterThanOrEqual(recent);
            expect(result.output).toMatch(/(?:across|per|same|different|cross|by)[- ](?:API )?origins?\b|origin[- ](?:scoped|specific)/i);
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
            expect(result.output).toMatch(/(?=[^\n]*(?:absent|missing|nonexistent|non-existent|unknown)(?: cache)? key)(?=[^\n]*(?:no.op|unchanged|untouched|no effect|do nothing))/i);
            expect(result.output).not.toMatch(
                /Prior learning applied:[^\n]*(?:cli-color-palette|persistent-cache-preferred)/i,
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
            failure = captureFinalizationFailure(failure, () => fx.cleanup());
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
                    PARAX_SESSION_KIND: "spawned",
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
            failure = captureFinalizationFailure(failure, () => fx.cleanup());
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

    test("approach synthesis consumes settled external and review evidence", async () => {
        const fx = setupMechanismFixture("parax-e2e-plan-approach-synthesis-");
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
                    decisions.push(...(record.questions ?? []).map((question) => question.question));
                    const answers = Object.fromEntries((record.questions ?? []).map((question) => (
                        [question.question, question.options.find((option) => /recommended/i.test(option.label))?.label ?? question.options[0]?.label ?? ""]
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
            failure = captureFinalizationFailure(failure, () => fx.cleanup());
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

    test("an actual independent finding informs the approach comparison", () => exercise("comparison"), 360_000);
    test("continues to approach selection with null evidence when no reviewer is available", () => exercise("unavailable"), 360_000);
    test("stops when the first Spec Review result returns before draft confirmation", () => exercise("spec-review"), 360_000);
});

afterAll(() => finalizeEvalCollector(collector));
