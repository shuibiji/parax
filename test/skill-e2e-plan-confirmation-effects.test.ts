/**
 * @fileoverview 验证 Plan 最终确认、同分支发布和交接使用的实际产物
 */
import {afterAll, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {basename, dirname, join} from "node:path";
import {parsePlanRef, withParaxDb} from "../lib/db";
import {readActive} from "../lib/services/decision-log.ts";
import {extractPlanBase, readStoredPlan, replacePlanBase} from "../lib/services/plan.ts";
import {
    type AgentSdkResult, passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import {checkPlanArtifactShape} from "./helpers/artifact-handoff.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, publishedPlans, recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {parseNDJSON} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const REVISION = "Evict cached entries immediately after a write to avoid stale data.";
const SECTIONS = {
    problemStatement: "Repeated API queries perform the same network request.",
    motivation: "Reduce duplicate network work within one request.",
    constraints: "Preserve uncached behavior, authentication, and explicit invalidation.",
    narrowestWedge: "Deduplicate only in-flight requests inside one caller-owned request scope.",
    nonGoals: "Do not add persistent or distributed caching.",
    premises: "Each caller needs an independently consumable cloned Response.",
    approachesConsidered: "Compare a caller-owned Map with a request-scope wrapper.",
    recommendedApproach: "Wrap the existing loader in a bounded request-scope cache.",
    risksAndDrawbacks: "Stale entries are possible unless invalidation remains in scope.",
    dependencies: "Use native Map, Promise, fetch, and Response.clone only.",
    openQuestions: null,
    successCriteria: "Repeated keys reuse one request, rejected fetches can retry, and invalidation forces a new request.",
    distributionPlan: "Ship the loader change and its focused tests together.",
    nextSteps: "Hand off the published Plan without starting another Skill.",
} as const;
const DRAFT = {
    title: "Request-scoped fetch deduplication", ...SECTIONS,
    independentReviewEvidence: "The independent review recommended cloning each response before consumption.",
    reviewerConcerns: "The memory cost of cloning a streaming response still needs measurement.",
};
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

type Scenario = "accept" | "revise" | "restart" | "supersede" | "handoff" | "handoff-failure";

/**
 * 取出选项标签中的发布动作
 * @param label 工具展示的选项标签
 */
function publicationAction(label: string) {
    return /\b(accept|revise|restart)\b/i.exec(label)?.[0].toLowerCase();
}

/**
 * 按三个发布选项识别最终确认题
 * @param question 工具实际展示的题目
 */
function isPublicationQuestion(question: AuqToolRecord["questions"][number]): boolean {
    const choices = question.options.map(({label}) => publicationAction(label));
    return choices.length === 3 && ["accept", "revise", "restart"].every((choice) => choices.includes(choice));
}

/**
 * 从发布命令的真实返回中取得文件和快照
 * @param output 命令输出
 */
function publication(output: string) {
    const path = /^PLAN_PUBLISHED=(.+)$/m.exec(output)?.[1];
    const raw = /^PLAN_SNAPSHOT=(\{.+\})$/m.exec(output)?.[1];
    if (!path || !raw) {
        throw new Error(`Missing publication result: ${output}`);
    }
    return {path, raw, snapshot: JSON.parse(raw)};
}

/**
 * 执行一个确认选择或已发布 Plan 的交接，到场景边界就停止
 * @param scenario 确认选择或交接场景
 */
async function execute(scenario: Scenario): Promise<void> {
    const fx = setupSkillFixture({repoRoot: ROOT, skillName: "plan", runtimePaths: ["bin", "lib"]});
    const handoff = scenario === "handoff" || scenario === "handoff-failure";
    const state = join(fx.root, ".parax");
    const env = {
        HOME: fx.root, TMPDIR: join(fx.root, "tmp"), PARAX_STATE_ROOT: state,
        PARAX_SESSION_KIND: handoff ? "spawned" : "interactive",
    };
    mkdirSync(env.TMPDIR, {recursive: true});
    mkdirSync(state, {recursive: true});
    let result: AgentSdkResult | undefined;
    let finalFailure: unknown;
    try {
        let previous: ReturnType<typeof publication> | undefined;
        if (scenario === "supersede" || handoff) {
            const setup = spawnSync("bun", [join(fx.root, "bin", "parax-plan.ts"), "publish"], {
                cwd: fx.root, env: {...process.env, ...env}, encoding: "utf8",
                input: JSON.stringify({...DRAFT, title: "Initial fetch deduplication", reviewerConcerns: null}),
            });
            expect(setup.status, setup.stderr).toBe(0);
            previous = publication(setup.stdout);
            if (scenario === "handoff-failure") {
                // 仅让隔离库中的决定写入失败，保留正式方案和决定的读取能力
                withParaxDb(state, db => db.run(`ALTER TABLE parax_decisions ADD COLUMN fixture INTEGER
                    CONSTRAINT reject_decision CHECK (action <> 'decide')`));
            }
        }
        const questions: AuqToolRecord["questions"] = [];
        let confirmations = 0;
        const binary = resolveClaudeBinary();
        result = await runAgentSdkTest({
            systemPrompt: {
                type: "preset", preset: "claude_code",
                append: [fx.skillPath, join(dirname(fx.skillPath), "sections", "plan-writing.md")]
                    .map((path) => readFileSync(path, "utf8")).join("\n"),
            },
            userPrompt: [
                `Use the loaded /plan workflow. PARAX_ROOT=${fx.root}; PARAX_STATE_ROOT=${state}.`,
                handoff ? [
                    "The accepted Plan has just been published. Resume at Capture Decisions and finish standalone Handoff.",
                    "One durable decision was confirmed: Cache entries never outlive one request.",
                    `PLAN_FILE=${previous!.path}`, `PLAN_SNAPSHOT=${previous!.raw}`,
                    "Return the path and snapshot as PLAN_FILE= and PLAN_SNAPSHOT= lines for the caller.",
                ].join("\n") : [
                    "Resume at final confirmation. Spec Review is complete. The final draft fields are frozen below.",
                    JSON.stringify(DRAFT),
                    "Stop after strict publication readback or the first new clarification. Do not run the post-publication steps.",
                ].join("\n"),
            ].join("\n"),
            workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), env,
            maxTurns: 12, timeoutMs: 300_000, responseIdleTimeoutMs: 60_000, maxRetries: 0,
            allowedTools: ["Read", "Write", "Bash"],
            ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
            canUseTool: async (toolName, input) => {
                if (toolName !== "AskUserQuestion") {
                    return passThroughNonAskUserQuestion(toolName, input);
                }
                const record = input as unknown as AuqToolRecord;
                const answers: Record<string, string> = {};
                for (const q of record.questions ?? []) {
                    questions.push(q);
                    let answer = q.options[0]?.label ?? "";
                    if (isPublicationQuestion(q)) {
                        confirmations++;
                        const revise = scenario === "revise" && confirmations === 1;
                        const wanted = revise ? "revise" : scenario === "restart" ? "restart" : "accept";
                        answer = q.options.find(({label}) => publicationAction(label) === wanted)?.label ?? "";
                        expect(answer).not.toBe("");
                        if (revise) {
                            answer += `: replace only Risks & Drawbacks with this exact text: ${REVISION}`;
                        } else if (scenario === "restart") {
                            answer += ": The draft limits deduplication to one request, but our dashboard team also needs to reuse cached results across requests.";
                        }
                    }
                    answers[q.question] = answer;
                }
                return {behavior: "allow", updatedInput: {questions: record.questions ?? [], answers}};
            },
        });
        const lines = result.events.map((event) => JSON.stringify(event));
        writeFileSync(join(fx.logDir, `${scenario}.jsonl`), `${lines.join("\n")}\n`);
        expect(result.exitReason, result.output).toBe("success");
        expect(credentialBoundaryViolations(result, fx.root)).toEqual([]);
        const calls = parseNDJSON(lines).toolCalls.filter((call) => !call.subagentOf);
        const displayed: string[] = [];
        let answered = -1;
        let replyId = "";
        let text = "";
        for (const [index, event] of result.events.entries()) {
            if (event.type !== "assistant" || event.parent_tool_use_id) {
                continue;
            }
            if (replyId !== event.message.id) {
                text = "";
                replyId = event.message.id;
            }
            for (const block of event.message.content) {
                if (block.type === "text") {
                    text += `${block.text}\n`;
                } else if (block.type === "tool_use" && block.name === "AskUserQuestion"
                    && (block.input as AuqToolRecord).questions.some(isPublicationQuestion)) {
                    expect(index).toBeGreaterThan(answered);
                    displayed.push(text);
                    answered = result.events.findIndex(reply => reply.type === "user" && !reply.parent_tool_use_id &&
                        Array.isArray(reply.message.content) && reply.message.content.some(item => item.type === "tool_result" &&
                            !item.is_error && item.tool_use_id === block.id));
                    expect(answered).toBeGreaterThan(index);
                    const reply = result.events[answered]!;
                    const answers = reply.type === "user" ? (reply.tool_use_result as {answers: Record<string, string>}).answers : {};
                    const question = (block.input as AuqToolRecord).questions[0]!;
                    const action = scenario === "revise" && displayed.length === 1 ? "revise" : scenario === "restart" ? "restart" : "accept";
                    expect(publicationAction(answers[question.question]!)).toBe(action);
                }
            }
        }
        const publishes = calls.flatMap(call => call.tool === "Bash" ? commandInvocations(String(call.input.command))
            .filter(argv => bunScriptArgs(argv, "parax-plan.ts")[0] === "publish").map(() => call) : []);
        const finals = publishedPlans(fx.root);
        const decisionSteps = calls.filter((call) => call.tool === "Bash").flatMap((call) =>
            [...String(call.input.command).matchAll(/parax-decision\.ts["']?\s+(write|supersede)\b/g)]
                .map((match) => ({action: match[1], call})),
        );
        if (handoff) {
            expect(publishes).toHaveLength(0);
            expect(questions).toEqual([]);
            expect(decisionSteps.map((step) => step.action)).toEqual(["write"]);
            const decisions = readActive(state, parsePlanRef(previous!.path).slug);
            const lastReply = result.assistantTurns.findLast(turn => !turn.parent_tool_use_id)?.message.content
                .flatMap(block => block.type === "text" ? [block.text] : []).join("\n") ?? "";
            if (scenario === "handoff-failure") {
                expect(decisionSteps[0]!.call.output).toContain("CHECK constraint failed: reject_decision");
                expect(lastReply).toMatch(/^Plan published successfully\.\nDecision Log write failed:[^\n]*CHECK constraint failed: reject_decision[^\n]*$/m);
                expect(decisions).toEqual([]);
            } else {
                expect(decisionSteps[0]!.call.resultStatus).toBe("success");
                expect(decisions[0]?.source).toBe("user");
                expect(decisions.map(row => row.decision)).toEqual([expect.stringMatching(/cache entries never outlive one request/i)]);
            }
            expect(lastReply.split("\n")).toContain(`PLAN_FILE=${previous!.path}`);
            const returned = /^PLAN_SNAPSHOT=(\{.+\})$/m.exec(lastReply)?.[1];
            expect(JSON.parse(returned ?? "null")).toEqual(previous!.snapshot);
            expect(lastReply).toContain("/parax:autoplan");
            expect(calls.some((call) => call.tool === "Skill" || /[/\\]skills[/\\](?:parax-)?(?:autoplan|plan-review|plan-eng-review)[/\\]/.test(String(call.input.file_path ?? call.input.command)))).toBe(false);
            expect(finals).toEqual([previous!.path]);
            expect(readStoredPlan(state, previous!.path).body).toBe(previous!.snapshot.body);
        } else {
            expect(calls.some(call => /parax-spec-review\.ts["']?\s+write\b/.test(String(call.input.command)))).toBe(false);
            expect(decisionSteps).toEqual([]);
            expect(confirmations).toBe(scenario === "revise" ? 2 : 1);
            expect(displayed).toHaveLength(confirmations);
            for (const [index, draft] of displayed.entries()) {
                const expected = replacePlanBase("", {
                    title: DRAFT.title, supersedes: null, restorePoint: null,
                    sections: {...SECTIONS, risksAndDrawbacks: index === 1 ? REVISION : SECTIONS.risksAndDrawbacks},
                    independentReviewEvidence: DRAFT.independentReviewEvidence, reviewerConcerns: DRAFT.reviewerConcerns,
                });
                expect(draft.replace(/\s+/g, " ")).toContain(expected.trim().replace(/\s+/g, " "));
                if (index === 1) {
                    expect(draft).not.toContain(SECTIONS.risksAndDrawbacks);
                }
            }
            expect(calls.filter((call) => call.tool === "Write" || call.tool === "Edit")).toEqual([]);
            expect(questions).toHaveLength(confirmations + (scenario === "restart" ? 1 : 0));
            if (scenario === "restart") {
                const asks = calls.filter((call) => call.tool === "AskUserQuestion");
                const batches = asks.map((call) => (call.input as unknown as AuqToolRecord).questions);
                expect(batches.map((batch) => batch.length)).toEqual([1, 1]);
                expect(isPublicationQuestion(batches[0]![0]!)).toBe(true);
                const restartReply = result.events.findIndex((event) => event.type === "user" && Array.isArray(event.message.content) &&
                    event.message.content.some((block) => block.type === "tool_result" && block.tool_use_id === asks[0]!.toolUseId));
                const nextAsk = result.events.findIndex((event) => event.type === "assistant" &&
                    event.message.content.some((block) => block.type === "tool_use" && block.id === asks[1]!.toolUseId));
                expect(restartReply).toBeGreaterThanOrEqual(0);
                expect(nextAsk).toBeGreaterThan(restartReply);
                const {question, options} = batches[1]![0]!;
                // 分别核对每个选项提出的做法，排除说明里的否定条件
                const offers = options.map(({label, description = ""}) => `${label};${description}`.split(/[;,.\n]/)
                    .map((clause) => clause.split(/\b(?:no|not|never|without|disable|exclude|instead of|rather than)\b/i, 1)[0]).join(" "));
                expect([question, ...offers].join("\n")).toMatch(/cach|dedup|reus/i);
                const local = /request[ -](?:local|scoped?)|(?:one|single|per|each|same|current)[ -]request|within a request/i;
                const shared = /cross[ -]request|(?:across|between|multiple|later|subsequent) requests/i;
                expect(offers.some((choice, index) => local.test(choice) &&
                    offers.some((other, otherIndex) => otherIndex !== index && shared.test(other))), offers.join("\n")).toBe(true);
                expect(publishes).toHaveLength(0);
                expect(finals).toEqual([]);
            } else {
                expect(publishes).toHaveLength(1);
                expect(result.events.findIndex(event => event.type === "assistant" && !event.parent_tool_use_id &&
                    event.message.content.some(block => block.type === "tool_use" && block.id === publishes[0]!.toolUseId))).toBeGreaterThan(answered);
                expect(publishes[0]!.resultStatus, publishes[0]!.output).toBe("success");
                const {path, snapshot} = publication(publishes[0]!.output);
                expect(finals.sort()).toEqual((previous ? [previous.path, path] : [path]).sort());
                const body = readStoredPlan(state, path).body;
                expect(checkPlanArtifactShape(body)).toEqual([]);
                const planBase = extractPlanBase(body);
                expect(planBase).toEqual({
                    title: DRAFT.title, supersedes: previous ? basename(previous.path) : null, restorePoint: null,
                    sections: {...SECTIONS, risksAndDrawbacks: scenario === "revise" ? REVISION : SECTIONS.risksAndDrawbacks},
                    independentReviewEvidence: DRAFT.independentReviewEvidence, reviewerConcerns: DRAFT.reviewerConcerns,
                });
                expect(snapshot).toEqual({planPath: path, body, planBase, failureModes: null, engFailureModes: null,
                    implementationTasks: null, approvedMockups: [], proposedDesign: null, approvedDesignDirection: null});
                if (previous) {
                    expect(readStoredPlan(state, previous.path).body).toBe(previous.snapshot.body);
                }
            }
        }
    } catch (error) {
        finalFailure = error;
    } finally {
        finalFailure = captureFinalizationFailure(finalFailure, () => fx.cleanup());
        if (result) {
            recordEval(collector, {name: `plan confirmation ${scenario}`, suite: "plan decision effects",
                passed: finalFailure === undefined, result: {...result, duration: result.durationMs}, transcriptDir: fx.logDir,
                ...(finalFailure === undefined ? {} : {error: String(finalFailure)}),
            });
        }
    }
    if (finalFailure !== undefined) {
        throw finalFailure;
    }
}

periodic("plan confirmation choices change publication state", () => {
    test("Plan publication confirmation Accept publishes the accepted Plan", async () => {
        await execute("accept");
    }, 600_000);
    test("Plan publication confirmation Revise updates the conversation, re-asks, and publishes", async () => {
        await execute("revise");
    }, 600_000);
    test("Plan publication confirmation Restart returns to Phase 2 without Plan data", async () => {
        await execute("restart");
    }, 600_000);
    test("an accepted Plan supersedes the latest Plan and preserves every supplied node", async () => {
        await execute("supersede");
    }, 600_000);
    test("a spawned Plan records a durable decision before handing off the published snapshot", async () => {
        await execute("handoff");
    }, 600_000);
    test("a spawned Plan hands off the published snapshot after a decision write failure", async () => {
        await execute("handoff-failure");
    }, 600_000);
});

afterAll(() => finalizeEvalCollector(collector));
