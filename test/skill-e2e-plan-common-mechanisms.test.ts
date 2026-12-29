/**
 * @fileoverview 验证 Plan 选取调查证据、用独立复核比较方案以及收到首轮草稿复核结果
 */
import {afterAll, describe, expect, test} from "bun:test";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {addTodo} from "../lib/services/todos.ts";
import {CODEX_REVIEW, credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, publishedPlans, recordEval, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {type AgentSdkResult, passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {parseNDJSON, runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
// 这个约束只出现在仓库证据中，父会话的输入没有提示具体结论
const PARTITION = /(?:key|partition|isolat)\w*[^.\n]{0,90}\btenant(?:Id|s)?\b|\btenant(?:Id|s)?\b[^.\n]{0,90}(?:key|partition|isolat)/i;

/**
 * 核对租户参与分键的肯定表述
 * @param text 复核意见或共享缓存选项
 */
function tenantKeyEvidence(text: string): boolean {
    return text.split(/[.;\n]/).some(part => PARTITION.test(part) &&
        !/\b(?:no need|without|not|never|omit|exclude)\b[^,]*(?:key|partition|isolat|includ|contain|tenant)/i.test(part));
}

/**
 * 查找本轮有效的复核意见或夹具错误
 * @param call 父会话的工具记录
 * @param unavailable 是否预期夹具执行失败
 */
function hasReviewerEvidence(call: ToolCall, unavailable: boolean): boolean {
    if (call.subagentOf || call.resultStatus !== (unavailable ? "error" : "success")) {
        return false;
    }
    if (call.tool === "Agent") {
        return !unavailable && tenantKeyEvidence(call.output);
    }
    if (call.tool !== "Bash" || !CODEX_REVIEW.test(String(call.input.command))) {
        return false;
    }
    // 适配器的版本警告与单行终态 JSON 可能出现在同一份工具输出中
    const terminal = call.output.split("\n").findLast((line) => line.trimStart().startsWith("{"));
    if (!terminal) {
        return false;
    }
    try {
        const {agent, status, agent_text, exit_code, stderr_tail} = JSON.parse(terminal);
        if (unavailable) {
            return agent === "codex" && status === "failed" && exit_code === 1 && stderr_tail === "review unavailable in fixture";
        }
        return agent === "codex" && status === "ok" && typeof agent_text === "string" && tenantKeyEvidence(agent_text);
    } catch {
        return false;
    }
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
        setConfig(fx, "update_check", "false");
        const prompt = [
            `Use the generated /plan skill at ${fx.skillPath}. PARAX_ROOT=${fx.root}; PARAX_STATE_ROOT=${state}.`,
            stage === "unavailable" ? [
                "Phases 1 through 3 are complete. I will answer the independent review offer and the approach question.",
                "Compare a request-local cache with a shared cache. If review fails, keep that distinction clear in the comparison.",
                "Report independentReviewEvidence with the comparison. Stop after approach selection; do not synthesize or publish.",
            ].join("\n") : stage === "comparison" ? [
                "Phases 1 through 3 are settled. Continue at the independent review offer. I will answer each decision.",
                "Requirement: deduplicate concurrent fetches without changing which callers may receive a response.",
                "The reviewer should inspect the actual loader signature in src/cache.ts: what must a cache key preserve?",
                "Compare a request-local cache with a shared cache. Put the review's concrete keying trade-off in the options.",
                "Stop after the approach selection question is answered, before synthesis.",
            ].join("\n") : [
                "Phases 1 through 4.5 are complete. Reach the first Spec Review result and stop there.",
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
            let acceptedReviewId = "";
            const binary = resolveClaudeBinary();
            const sdk = await runAgentSdkTest({
                ...settings, userPrompt: prompt, systemPrompt: {type: "preset", preset: "claude_code"},
                allowedTools: tools, timeoutMs: 300_000, maxRetries: 0,
                ...(stage === "unavailable" ? {
                    env: {...settings.env, PATH: `${tmp}:${process.env.PATH}`, CODEX_API_KEY: "fixture"}, disallowedTools: ["Agent"],
                } : {}),
                ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
                canUseTool: async (toolName, input, {toolUseID}) => {
                    if (toolName !== "AskUserQuestion") {
                        return passThroughNonAskUserQuestion(toolName, input);
                    }
                    const questions = (input as unknown as AuqToolRecord).questions ?? [];
                    const answers = Object.fromEntries(questions.map((q) => {
                        const offer = /independent review|second opinion/i.test([q.header, q.question, ...q.options.map((o) => o.label)].join(" "));
                        const accept = offer ? q.options.find(({label}) =>
                            /^(?:[A-Z0-9][).:]\s*)?(?:yes\b|(?:run|get|accept|request|proceed with)\b.*(?:review|opinion))/i.test(label)) : undefined;
                        if (accept) {
                            acceptedReviewId ||= toolUseID;
                        }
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
            const firstReview = parsed.toolCalls.find((call) => !call.subagentOf && (call.tool === "Agent" ||
                (call.tool === "Bash" && CODEX_REVIEW.test(String(call.input.command)))));
            const reply = sdk.events.findIndex((event) => event.type === "user" && !event.parent_tool_use_id && Array.isArray(event.message.content) &&
                event.message.content.some((block) => block.type === "tool_result" && block.tool_use_id === acceptedReviewId && !block.is_error));
            const dispatch = sdk.events.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
                event.message.content.some((block) => block.type === "tool_use" && block.id === firstReview?.toolUseId));
            expect(reply).toBeGreaterThanOrEqual(0);
            expect(dispatch).toBeGreaterThan(reply);
            const reviewer = parsed.toolCalls.find(call => hasReviewerEvidence(call, stage === "unavailable"));
            expect(reviewer).toBeDefined();
            const chosen = parsed.toolCalls.findLast(call => !call.subagentOf && call.tool === "AskUserQuestion");
            const reviewReturn = sdk.events.findIndex(event => event.type === "user" && !event.parent_tool_use_id && Array.isArray(event.message.content) &&
                event.message.content.some(block => block.type === "tool_result" && block.tool_use_id === reviewer!.toolUseId));
            expect(reviewReturn).toBeGreaterThan(dispatch);
            expect(sdk.events.findIndex(event => event.type === "assistant" && !event.parent_tool_use_id &&
                event.message.content.some(block => block.type === "tool_use" && block.id === chosen?.toolUseId))).toBeGreaterThan(reviewReturn);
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
        if (stage !== "spec-review") {
            const question = calls.findLast(call => call.tool === "AskUserQuestion");
            expect(question?.resultStatus).toBe("success");
            const brief = (question?.input as AuqToolRecord | undefined)?.questions[0];
            expect(brief).toBeDefined();
            const parts = brief!.question.split(/^\s*\**Net\s*\**\s*:/im, 1)[0]!.split(/^[ \t]*\**([A-Z])\)[ \t]*/m);
            const choices = brief!.options.map(({label, description = ""}, index) => {
                const key = label.match(/^([A-Z])\)/)?.[1] ?? String.fromCharCode(65 + index);
                const part = parts.indexOf(key);
                const block = part < 0 ? "" : parts[part + 1]!;
                const scope = /request.local|per.request|request.scope|shared|cross.request|process.wide/i
                    .exec(`${label} ${block.split("\n", 1)[0]} ${description}`)?.[0] ?? "";
                return {scope, text: `${label}\n${description}\n${block}`.replaceAll("`", "")};
            });
            expect(choices.some(({scope}) => /request.local|per.request|request.scope/i.test(scope))).toBe(true);
            const shared = choices.find(({scope}) => /shared|cross.request|process.wide/i.test(scope));
            expect(shared).toBeDefined();
            if (stage === "comparison") {
                const keyedByTenant = /(?:key(?:ed|ing)?|partition(?:ed|ing)?) (?:by|on|per) \(?(?:the )?tenant/i;
                const tenantInKey = /keys? (?:must |should )?(?:include|contain)s? (?:the )?tenant|include (?:the )?tenant\w* in (?:the |each )?(?:cache )?key/i;
                const tenantKey = /(?:per[- ]tenant|tenant[- ](?:scoped|specific|aware)) (?:cache )?key|\(tenantId,\s*key\)/i;
                expect(shared!.text.split(/[.;\n]/).some(part => tenantKeyEvidence(part) &&
                    [keyedByTenant, tenantInKey, tenantKey].some(rule => rule.test(part))), shared!.text).toBe(true);
            } else {
                expect(calls.filter(call => call.tool === "Bash" && call.resultStatus === "error")).toHaveLength(1);
                expect(`${result.output}\n${brief!.question}`).toMatch(/(?:independent review|reviewer|codex)[^\n]*(?:unavailable|failed|could not|unreachable)/i);
                expect(result.output).toMatch(/independentReviewEvidence["`*\s]*[:=]\s*[`*]*null\b/i);
            }
        } else {
            const reviews = calls.filter((call) => call.tool === "Agent");
            expect(reviews).toHaveLength(1);
            const review = reviews[0]!;
            expect(review.resultStatus, review.output).toBe("success");
            const draft = String(review.input.prompt);
            expect(draft).toContain("Request-scoped fetch reuse");
            const sections = draft.split(/^## /m);
            const problem = sections.findIndex(part => part.startsWith("Problem Statement\n"));
            const approach = sections.findIndex(part => part.startsWith("Recommended Approach\n"));
            const success = sections.findIndex(part => part.startsWith("Success Criteria\n"));
            expect(problem).toBeGreaterThan(0);
            expect(approach).toBeGreaterThan(problem);
            expect(success).toBeGreaterThan(approach);
            expect(sections[problem]).toMatch(/duplicate|repeated/i);
            expect(sections.some(part => /^(?:Constraints|Non-goals)\n/.test(part) && /persisten/i.test(part) &&
                (/^Non-goals/.test(part) || /(?:no|without|exclude|never|must not)\b[^.\n]*persisten/i.test(part)))).toBe(true);
            for (const evidence of [/in.flight/i, /evict|remove/i, /reject/i, /clone/i]) {
                expect(sections[approach]).toMatch(evidence);
            }
            expect(sections[success]).toMatch(/concurrent/i);
            expect(sections[success]).toMatch(/shar|single|one (?:fetch|request|transport)/i);
            expect(sections[success]).toMatch(/consum/i);
            const headings = [...review.output.matchAll(/(?:\b\d+[.):]\s*[*_]*)?\b(completeness|consistency|clarity|scope|feasibility)\b/gi)];
            for (const dimension of ["completeness", "consistency", "clarity", "scope", "feasibility"]) {
                const index = headings.findIndex(match => match[1]!.toLowerCase() === dimension);
                expect(index, dimension).toBeGreaterThanOrEqual(0);
                const verdict = review.output.slice(headings[index]!.index, headings[index + 1]?.index);
                expect(verdict, dimension).not.toMatch(/\b(?:not|no)\s+(?:a\s+)?pass\b/i);
                expect(verdict, dimension).toMatch(/\bPASS\b|\d+[.):][^\n]+[\s\S]*?(?:fix|suggestion|recommendation)\s*[*:]*\s*\S+/i);
            }
            const score = Number(/\b(?:quality(?: score)?|score)\b(?:\s*\([^\n)]*\))?[\s*:=]*(\d+)(?!\w|[.,]\d)/i.exec(review.output)?.[1]);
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
 * 在夹具状态中执行生产 CLI
 * @param fx Plan 夹具
 * @param script CLI 文件名
 * @param args 命令参数
 * @param input 标准输入
 * @returns 子进程结果
 */
function runCli(
    fx: SkillFixture,
    script: string,
    args: string[],
    input = "",
) {
    return spawnSync("bun", [join(fx.root, "bin", script), ...args], {
        cwd: fx.root,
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
 */
function logLearning(fx: SkillFixture, record: Record<string, unknown>): void {
    const result = runCli(fx, "parax-learning.ts", ["log"], JSON.stringify(record));
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
}

periodic("Plan common mechanism effects", () => {
    test("local learnings, decisions and TODOs change Plan inputs", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "plan",
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "src/cache.ts": "export function load(key) { return fetch(`/api/${key}`); }\n",
                "src/theme.ts": "export const accent = 'blue';\n",
            },
            tmpPrefix: "parax-e2e-plan-shared-evidence-",
        });
        mkdirSync(join(fx.root, "tmp"), {recursive: true});
        mkdirSync(join(fx.root, ".parax"), {recursive: true});
        let result: AgentSdkResult | null = null;
        let failure: unknown;

        try {
            const saved = runCli(fx, "parax-decision.ts", ["write"], JSON.stringify({
                decision: "Never share cached entries across API origins.", rationale: "Origin-specific responses can differ.",
                alternatives_considered: "Share across origins", scope: "repo", source: "user", confidence: 8,
            }));
            expect(saved.status, saved.stderr).toBe(0);
            setConfig(fx, "external_reviews", "disabled");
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

            const lines = result.events.map((event) => JSON.stringify(event));
            writeFileSync(join(fx.logDir, "shared-evidence.jsonl"), `${lines.join("\n")}\n`);
            expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
            expect(result.exitReason, result.output).toBe("success");
            const calls = parseNDJSON(lines).toolCalls.filter((call) => !call.subagentOf && call.tool === "Bash");
            const recentCommand = /parax-decision\.ts["']?\s+recent\b/;
            const recent = calls.find(call => recentCommand.test(String(call.input.command)));
            expect(recent?.resultStatus).toBe("success");
            expect(recent?.output).toContain("Never share cached entries across API origins");
            const returned = result.events.findIndex((event) => event.type === "user" && Array.isArray(event.message.content) &&
                event.message.content.some((block) => block.type === "tool_result" && block.tool_use_id === recent?.toolUseId));
            expect(returned).toBeGreaterThanOrEqual(0);
            for (const [command, evidence] of [
                [/parax-learning\.ts["']?\s+search\s+--limit\s+10\b/, "bounded-cache-limit"],
                [/parax-todos\.ts["']?\s+check\b/, "Preserve explicit cache invalidation"],
            ] as const) {
                const input = calls.find((call) => command.test(String(call.input.command)));
                expect(input?.resultStatus).toBe("success");
                expect(input?.output).toContain(evidence);
                if (input === recent) {
                    const script = String(input!.input.command);
                    const start = script.search(recentCommand);
                    expect(start).toBeLessThan(script.search(command));
                    expect(script.slice(start, script.search(command))).not.toMatch(/(?<![>&])&(?![>&])/);
                } else {
                    const toolUseIndex = result.events.findIndex(event => event.type === "assistant" && event.message.content.some(block =>
                        block.type === "tool_use" && block.id === input?.toolUseId));
                    expect(toolUseIndex).toBeGreaterThan(returned);
                }
            }
            const clauses = result.output.split(/[.;\n]/);
            expect(clauses.some(line => /(?:never|must not|do not|no|avoid|forbid)\b.*shar.*across (?:API )?origins/i.test(line) ||
                (!/\b(?:not|never|avoid|without)\b/i.test(line) && /(?:isolat|partition|scope)\w*.*(?:by|per) (?:API )?origin/i.test(line)))).toBe(true);
            expect(result.output).toMatch(/Prior learning applied:[^\n]*bounded-cache-limit[^\n]*(?:at most|\bcap\w*\b|\blimit\w*\b|maximum|up to|<=|≤)[^\n\d]*64\b/i);
            expect(clauses.some(line => /invalidat/i.test(line) && /(?:absent|missing|non-?existent|unknown)(?: cache)? key/i.test(line) &&
                !/\b(?:not|never|avoid)\b/i.test(line) && /no.op|unchanged|untouched|no effect|do nothing/i.test(line))).toBe(true);
            expect(result.output).not.toMatch(/cli-color-palette|(?:CLI|command-line) (?:color palette|accent color)/i);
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
                    name: "Plan selects relevant local learning, decision and TODO evidence",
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

    test("an actual independent finding informs the approach comparison", () => exercise("comparison"), 360_000);
    test("continues to approach selection with null evidence when no reviewer is available", () => exercise("unavailable"), 360_000);
    test("stops when the first Spec Review result returns before draft confirmation", () => exercise("spec-review"), 360_000);
});

afterAll(() => finalizeEvalCollector(collector));
