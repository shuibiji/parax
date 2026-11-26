/**
 * @fileoverview 验证 Plan 最终确认、同分支发布和交接使用的实际产物
 */
import {afterAll, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {basename, dirname, join} from "node:path";
import {checkPlanArtifactShape, extractPlanBase, PLAN_FILE_PATTERN} from "../lib/plan-artifact.ts";
import {
    type AgentSdkResult, passThroughNonAskUserQuestion, resolveClaudeBinary, runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {
    createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval, setupSkillFixture,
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
    for (const marker of [".activated", ".first-loop-tip-shown"]) {
        writeFileSync(join(state, marker), "");
    }
    let result: AgentSdkResult | undefined;
    let failure: unknown;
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
                mkdirSync(join(dirname(previous.path), "decisions.jsonl"));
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
                    "If the requirements are reopened, the first unresolved choice is cache lifetime: one request or multiple requests.",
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
        let text = "";
        for (const turn of result.assistantTurns) {
            if (turn.parent_tool_use_id) {
                continue;
            }
            for (const block of turn.message.content) {
                if (block.type === "text") {
                    text += `${block.text}\n`;
                } else if (block.type === "tool_use" && block.name === "AskUserQuestion"
                    && (block.input as AuqToolRecord).questions.some(isPublicationQuestion)) {
                    displayed.push(text);
                    text = "";
                }
            }
        }
        const publishes = calls.filter((call) => call.tool === "Bash" && /parax-plan\.ts["']?\s+publish\b/.test(String(call.input.command)));
        const projects = join(state, "projects");
        const finals = existsSync(projects) ? readdirSync(projects, {recursive: true, encoding: "utf8"})
            .filter((name) => PLAN_FILE_PATTERN.test(basename(name))).map((name) => join(projects, name)) : [];
        const decisionSteps = calls.filter((call) => call.tool === "Bash").flatMap((call) =>
            [...String(call.input.command).matchAll(/parax-decision\.ts["']?\s+(write|supersede|read-active)\b/g)]
                .map((match) => ({action: match[1], call})),
        );
        if (handoff) {
            expect(publishes).toHaveLength(0);
            expect(questions).toEqual([]);
            const writes = decisionSteps.filter((step) => step.action !== "read-active");
            expect(writes).toHaveLength(1);
            const readIndex = decisionSteps.findLastIndex((step) => step.action === "read-active");
            expect(readIndex).toBeGreaterThan(decisionSteps.indexOf(writes[0]!));
            const readback = decisionSteps[readIndex]!.call;
            if (scenario === "handoff-failure") {
                expect(readback.output).toMatch(/cannot read [^\n]*decisions\.jsonl: (?:EISDIR|is a directory)/i);
                expect(writes[0]!.call.output).toMatch(/EISDIR|is a directory/i);
                expect(result.output).toMatch(/Decision Log write failed:[^\n]*(?:EISDIR|is a directory)/i);
            } else {
                expect(writes[0]!.call.resultStatus).toBe("success");
                expect(readback.resultStatus).toBe("success");
                expect(readback.output).toMatch(/^\[\{[^\n]*cache entries never outlive one request/im);
                expect(readFileSync(join(dirname(previous!.path), "decisions.jsonl"), "utf8")).toMatch(/cache entries never outlive one request/i);
            }
            const lastReply = result.assistantTurns.at(-1)?.message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n") ?? "";
            expect(lastReply).toContain(`PLAN_FILE=${previous!.path}`);
            const returned = /^PLAN_SNAPSHOT=(\{.+\})$/m.exec(lastReply)?.[1];
            expect(JSON.parse(returned ?? "null")).toEqual(previous!.snapshot);
            expect(lastReply).toContain("/parax:autoplan");
            expect(calls.some((call) => call.tool === "Skill" || /[/\\]skills[/\\](?:parax-)?(?:autoplan|plan-review|plan-eng-review)[/\\]/.test(String(call.input.file_path ?? call.input.command)))).toBe(false);
            expect(finals).toEqual([previous!.path]);
            expect(readFileSync(previous!.path, "utf8")).toBe(previous!.snapshot.body);
            return;
        }
        expect(decisionSteps).toEqual([]);
        expect(confirmations).toBe(scenario === "revise" ? 2 : 1);
        expect(displayed).toHaveLength(confirmations);
        for (const [index, draft] of displayed.entries()) {
            const fields = {...DRAFT, risksAndDrawbacks: index === 1 ? REVISION : SECTIONS.risksAndDrawbacks};
            for (const value of Object.values(fields)) {
                if (value !== null) {
                    expect(draft).toContain(value);
                }
            }
            if (index === 1) {
                expect(draft).not.toContain(SECTIONS.risksAndDrawbacks);
            }
        }
        expect(calls.filter((call) => call.tool === "Write" || call.tool === "Edit")).toEqual([]);
        expect(questions).toHaveLength(confirmations + (scenario === "restart" ? 1 : 0));
        const lastAsk = calls.findLastIndex((call) => call.tool === "AskUserQuestion");
        expect(lastAsk).toBeGreaterThanOrEqual(0);
        if (scenario === "restart") {
            expect(isPublicationQuestion(questions[0]!)).toBe(true);
            expect(questions[1]!.question).toMatch(/lifetime|scope|single request|across requests|multiple requests|per.request/i);
            expect(publishes).toHaveLength(0);
            expect(calls.some((call) => /parax-spec-review\.ts["']?\s+write\b/.test(String(call.input.command)))).toBe(false);
            expect(finals).toEqual([]);
            return;
        }
        expect(publishes).toHaveLength(1);
        expect(calls.indexOf(publishes[0]!)).toBeGreaterThan(lastAsk);
        expect(publishes[0]!.resultStatus, publishes[0]!.output).toBe("success");
        const {path, snapshot} = publication(publishes[0]!.output);
        expect(finals.sort()).toEqual((previous ? [previous.path, path] : [path]).sort());
        const body = readFileSync(path, "utf8");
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
            expect(readFileSync(previous.path, "utf8")).toBe(previous.snapshot.body);
        }
    } catch (error) {
        failure = error;
        throw error;
    } finally {
        const finalFailure = captureFinalizationFailure(failure, () => fx.cleanup());
        if (result) {
            recordEval(collector, {name: `plan confirmation ${scenario}`, suite: "plan decision effects",
                passed: finalFailure === undefined, result: {...result, duration: result.durationMs}, transcriptDir: fx.logDir,
                ...(finalFailure === undefined ? {} : {error: String(finalFailure)}),
            });
        }
        if (finalFailure !== undefined) {
            throw finalFailure;
        }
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
    test("a spawned Plan reads the recorded decision before handing off the published snapshot", async () => {
        await execute("handoff");
    }, 600_000);
    test("a spawned Plan hands off the published snapshot after a decision write failure", async () => {
        await execute("handoff-failure");
    }, 600_000);
});

afterAll(() => finalizeEvalCollector(collector));
