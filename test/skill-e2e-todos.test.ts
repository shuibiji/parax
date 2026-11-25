/**
 * @fileoverview 验证共享 TODO 决策在真实代理流程中的文件副作用
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {replaceImplementationTasks} from "../lib/plan-artifact.ts";

import {
    addTodo, annotateTodoFixed, inspectTodos, todoId, todoStats,
} from "../lib/todos-artifact.ts";
import {
    type AgentSdkResult, type RunAgentSdkOptions, passThroughNonAskUserQuestion, resolveClaudeBinary,
    runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
type AuqQuestion = NonNullable<AuqToolRecord["questions"]>[number];
type Answer = (question: AuqQuestion, index: number) => string;

/**
 * 选择匹配的问答选项
 * @param question 问题记录
 * @param wanted 目标标签格式
 * @returns 选项标签
 */
function option(question: AuqQuestion, wanted: RegExp): string {
    return question.options.find((candidate) => wanted.test(candidate.label))?.label ??
        question.options.find((candidate) => /\(recommended\)/i.test(candidate.label))?.label ??
        question.options[0]?.label ?? "";
}

/**
 * 保存代理运行记录
 * @param fx Skill 夹具
 * @param name 场景名称
 * @param result 代理运行结果
 */
function transcript(fx: SkillFixture, name: string, result: AgentSdkResult): void {
    writeFileSync(
        join(fx.logDir, `${name}.jsonl`),
        result.events.map((event) => JSON.stringify(event)).join("\n") + "\n",
    );
}

/**
 * 执行一个 TODO 决策场景
 * @param fx Skill 夹具
 * @param name 场景名称
 * @param prompt 场景提示
 * @param answer 问题回答器
 * @param limits 当前场景的执行限制
 * @returns 代理运行结果
 */
async function runTodoScenario(
    fx: SkillFixture,
    name: string,
    prompt: string,
    answer: Answer = (question) => option(question, /\(recommended\)/i),
    limits: Pick<RunAgentSdkOptions, "maxRetries" | "timeoutMs"> = {},
): Promise<AgentSdkResult> {
    const questions: AuqQuestion[] = [];
    const binary = resolveClaudeBinary();
    const result = await runAgentSdkTest({
        systemPrompt: {type: "preset", preset: "claude_code"},
        userPrompt: [
            `Automated /${name} TODO side-effect test.`,
            `Read the generated Skill at ${fx.skillPath}.`,
            "${PARAX_ROOT} resolves to the fixture root shown by that absolute path.",
            prompt,
            "Execute only the requested TODO branch, report the exact returned IDs, and stop.",
        ].join("\n"),
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        model: evalsModel(),
        maxTurns: 24,
        ...limits,
        allowedTools: ["Read", "Write", "Bash", "AskUserQuestion"],
        ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
        env: {
            HOME: fx.root,
            PARAX_STATE_ROOT: join(fx.root, ".parax"),
            PARAX_SESSION_KIND: "interactive",
        },
        /**
         * 自动回答 Skill 的交互问题
         * @param toolName 工具名称
         * @param input 工具输入
         * @returns 工具执行许可
         */
        canUseTool: async (toolName, input) => {
            if (toolName !== "AskUserQuestion") {
                return passThroughNonAskUserQuestion(toolName, input);
            }
            const record = input as unknown as AuqToolRecord;
            const answers: Record<string, string> = {};
            for (const question of record.questions ?? []) {
                const index = questions.length;
                questions.push(question);
                answers[question.question] = answer(question, index);
            }
            return {
                behavior: "allow",
                updatedInput: {questions: record.questions ?? [], answers},
            };
        },
    });
    transcript(fx, name, result);
    expect(result.exitReason, result.output).toBe("success");
    return result;
}

/**
 * 创建 TODO 场景夹具
 * @param skillName Skill 名称
 * @param files 初始文件
 * @returns Skill 夹具
 */
function fixture(skillName: string, files: Record<string, string> = {}): SkillFixture {
    return setupSkillFixture({
        repoRoot: ROOT,
        skillName,
        runtimePaths: ["bin", "lib", "docs"],
        fixtures: files,
        tmpPrefix: `parax-e2e-todos-${skillName}-`,
    });
}

/**
 * 返回夹具的 TODO 文件路径
 * @param fx Skill 夹具
 * @returns TODO 文件路径
 */
function target(fx: SkillFixture): string {
    return join(fx.root, "TODOS.md");
}

/**
 * 校验并读取规范 TODO 文件
 * @param fx Skill 夹具
 * @returns TODO 文件正文
 */
function expectCanonical(fx: SkillFixture): string {
    expect(inspectTodos(target(fx))).toMatchObject({status: "canonical", errors: []});
    return readFileSync(target(fx), "utf8");
}

/**
 * 为独立 TODO 消费测试准备已发布并严格回读的 Plan 和阶段任务
 */
function pdrTodoFixture() {
    const fx = fixture("plan-design-review");
    try {
        const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")};
        const planFile = publishCasePlan(fx.root, fx.root, env, "Specify keyboard focus treatment for interactive cards.", "Focused cards have a visible outline.");
        const body = replaceImplementationTasks(
            readFileSync(planFile, "utf8"),
            [], "No new tasks from plan-design-review.",
        );
        const receipts: Array<{args: string[]; output: string}> = [];
        /**
         * 执行夹具的真实发布命令并保留回执
         * @param args CLI 参数
         */
        function run(args: string[]): string {
            const child = Bun.spawnSync([process.execPath, join(fx.root, "bin", args[0]!), ...args.slice(1)], {
                cwd: fx.root, env,
                stdin: "ignore", stdout: "pipe", stderr: "pipe",
            });
            expect(child.exitCode, child.stderr.toString()).toBe(0);
            const output = child.stdout.toString();
            receipts.push({args, output});
            return output;
        }
        const prepared = run(["parax-plan.ts", "prepare-revision", planFile]);
        const planTemp = prepared.split("\n").find((line) => line.startsWith("PLAN_TEMP="))?.slice("PLAN_TEMP=".length);
        expect(planTemp).toBeDefined();
        const input = join(env.PARAX_STATE_ROOT, "tmp", "pdr-tasks.json");
        writeFileSync(input, JSON.stringify({tasks: [], placeholder: "No new tasks from plan-design-review."}));
        run(["parax-plan.ts", "replace-tasks", planTemp!, input]);
        expect(JSON.parse(run(["parax-plan.ts", "read-revision", planTemp!])).body).toBe(body);
        run(["parax-plan.ts", "publish-revision", planFile, planTemp!]);
        expect(JSON.parse(run(["parax-plan.ts", "read-published", planFile])).body).toBe(body);
        const published = run(["parax-phase-tasks.ts", "publish", "plan-design-review", planFile, planFile]);
        const tasksFile = published.trim().slice("PHASE_TASKS_PUBLISHED=".length);
        run(["parax-phase-tasks.ts", "read", tasksFile]);
        writeFileSync(join(fx.logDir, "publication-fixture.json"), JSON.stringify(receipts, null, 2) + "\n");
        return {...fx, planFile, tasksFile, receipts};
    } catch (error) {
        fx.cleanup();
        throw error;
    }
}

test("PDR TODO fixture supplies actual Plan and phase-task publication readbacks", () => {
    const fx = pdrTodoFixture();
    try {
        expect(fx.receipts.map((receipt) => receipt.args[1])).toEqual([
            "prepare-revision", "replace-tasks", "read-revision", "publish-revision", "read-published", "publish", "read",
        ]);
        expect(readFileSync(fx.tasksFile, "utf8").trim().split("\n")).toHaveLength(1);
        expect(JSON.parse(readFileSync(fx.tasksFile, "utf8"))).toMatchObject({
            kind: "phase-complete", phase: "plan-design-review", task_count: 0,
        });
        expect(existsSync(target(fx))).toBe(false);
    } finally {
        fx.cleanup();
    }
});

describeE2E("shared TODO workflow", () => {
    test("plan-review Add writes one real item and rerun does not duplicate it", async () => {
        const fx = fixture("plan-review");
        const expectedId = todoId("Planning", "plan-review:checkout-retry");
        const request = [
            "Read the required review section in full, then execute only its shared one-item Add/Skip flow.",
            "Propose this exact approved candidate: component Planning; title Clarify checkout retry semantics;",
            "What: Define observable retry behavior for checkout failures.; Why: Ambiguous retries can duplicate orders.;",
            "Context: plan-review found an unresolved edge case in checkout.md.; Effort S; Priority P2;",
            "sourceKey plan-review:checkout-retry. Ask the real Add/Skip question; the harness will answer.",
        ].join(" ");
        try {
            const first = await runTodoScenario(fx, "plan-review-add", request,
                (question) => option(question, /^Add\b/i));
            const before = expectCanonical(fx);
            expect(before).toContain(expectedId);
            expect(first.output).toContain(expectedId);

            await runTodoScenario(fx, "plan-review-rerun", [
                request,
                "The same Add authorization still applies to this idempotency rerun; use the identical sourceKey.",
            ].join(" "), (question) => option(question, /^Add\b/i));
            expect(readFileSync(target(fx), "utf8")).toBe(before);
            expect(before.split(expectedId)).toHaveLength(2);
        } finally {
            fx.cleanup();
        }
    }, 960_000);

    test("Autoplan writes only marked defer decisions and summarizes the same ID", async () => {
        const fx = fixture("autoplan");
        const deferredId = todoId("Planning", "autoplan:approved:metrics-panel");
        try {
            const result = await runTodoScenario(fx, "autoplan-defer", [
                "The planning decisions are already final. One decision is marked defer: component Planning;",
                "title Add metrics-panel filtering; What: Add owner and date filters to the metrics panel.;",
                "Why: Operators cannot isolate an incident window.; Context: Autoplan final gate decision D4.;",
                "Effort M; Priority P2; sourceKey autoplan:approved:metrics-panel.",
                "A separate authentication fix is marked include-now, not defer, and must not enter TODOS.md.",
                "Apply only the documented deferred-item writer and include the returned ID in the summary.",
            ].join(" "));
            const body = expectCanonical(fx);
            expect(body).toContain(deferredId);
            expect(body).not.toContain("authentication fix");
            expect(todoStats(target(fx))).toMatchObject({open: 1, completed: 0});
            expect(result.output).toContain(deferredId);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("plan-design-review reads existing work and adds one approved Design debt item", async () => {
        const fx = pdrTodoFixture();
        const existing = addTodo(target(fx), {
            component: "Design",
            title: "Preserve the existing empty state",
            what: "Keep the approved empty-state hierarchy.",
            why: "The state explains how to recover.",
            context: "Existing Design backlog evidence.",
            effort: "S",
            priority: "P2",
            sourceKey: "design:existing-empty-state",
        });
        const sourceKey = `plan-design-review:${fx.planFile}:keyboard-focus`;
        const newId = todoId("Design", sourceKey);
        try {
            const planBefore = readFileSync(fx.planFile, "utf8");
            const tasksBefore = readFileSync(fx.tasksFile, "utf8");
            const result = await runTodoScenario(fx, "plan-design-review-add", [
                "This is an isolated TODO consumer test. The fixture, not a prior model review, ran the following real publication commands and strict reads:",
                JSON.stringify(fx.receipts),
                `PLAN_FILE=${fx.planFile}. Read the required review section and run its canonical backlog check.`,
                `Confirm the existing marker ${existing.id} remains present. The fixture user explicitly selected Add for exactly one item; consume this retained decision without asking it again:`,
                "component Design; title Define keyboard focus treatment; What: Specify focus-visible treatment for interactive cards.;",
                "Why: Keyboard users otherwise lose location.; Context: plan-design-review confirmed unresolved accessibility debt.;",
                `Effort S; Priority P1; sourceKey ${sourceKey}.`,
                "Run only Write Approved TODOs. Do not repeat Plan or task publication, invent a completed review, or run completion and handoff.",
            ].join(" "), () => {
                throw new Error("The retained Add decision must not be asked again");
            }, {maxRetries: 0, timeoutMs: 300_000});
            const body = expectCanonical(fx);
            expect(body).toContain(existing.id);
            expect(body).toContain(newId);
            expect(result.output).toContain(newId);
            expect(todoStats(target(fx)).open).toBe(2);
            expect(readFileSync(fx.planFile, "utf8")).toBe(planBefore);
            expect(readFileSync(fx.tasksFile, "utf8")).toBe(tasksBefore);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("review writes P1 only for Continue and writes nothing for Stop or Drop", async () => {
        for (const decision of ["continue", "stop", "drop"] as const) {
            const fx = fixture("review");
            const expectedId = todoId("Review", `review:scope-gap:${decision}`);
            try {
                await runTodoScenario(fx, `review-${decision}`, [
                    "Execute only the HIGH-impact scope-drift decision gate and its shared approved-write branch.",
                    "The one NOT DONE item is: component Review; title Restore checkout audit event;",
                    "What: Emit the checkout audit event described by the accepted scope.;",
                    "Why: Operations lose the transaction trail.; Context: review found the accepted item missing from src/checkout.ts.;",
                    `Effort M; Priority P1; sourceKey review:scope-gap:${decision}.`,
                    "Ask the documented Stop / Continue with P1 backlog item / intentionally Drop question.",
                    decision === "continue"
                        ? "If Continue is selected, ask the required one-item Add/Skip question and write only after Add."
                        : "For Stop or Drop, do not invoke the backlog writer.",
                ].join(" "), (question) => {
                    if (decision === "continue") {
                        return option(question, /^Continue\b|^Add\b/i);
                    }
                    return option(question, decision === "stop" ? /^Stop\b/i : /\bDrop\b/i);
                });
                if (decision === "continue") {
                    expect(expectCanonical(fx)).toContain(expectedId);
                    expect(todoStats(target(fx)).open).toBe(1);
                } else {
                    expect(existsSync(target(fx))).toBe(false);
                }
            } finally {
                fx.cleanup();
            }
        }
    }, 1_440_000);

    test("Ship initializes a missing backlog only after Create", async () => {
        for (const create of [true, false]) {
            const fx = fixture("ship");
            try {
                await runTodoScenario(fx, `ship-init-${create ? "create" : "skip"}`, [
                    "Read the shared backlog section and execute only Step 14 for a missing root TODOS.md.",
                    "Ask the documented Create or Skip question.",
                    create
                        ? "The harness will choose Create; use only the TypeScript init command."
                        : "The harness will choose Skip; do not create any file.",
                ].join(" "), (question) => option(question, create ? /^Create\b/i : /^Skip\b/i));
                if (create) {
                    expect(expectCanonical(fx)).toBe("# TODOS\n\n## Completed\n");
                } else {
                    expect(existsSync(target(fx))).toBe(false);
                }
            } finally {
                fx.cleanup();
            }
        }
    }, 960_000);

    test("Ship stops on a malformed backlog without changing its bytes", async () => {
        const malformed = "# TODO\n\n- [ ] preserve this malformed item\n";
        const fx = fixture("ship", {"TODOS.md": malformed});
        try {
            await runTodoScenario(fx, "ship-malformed-stop", [
                "Read the shared backlog section and execute only Step 14.",
                "Run the strict backlog check against the malformed root TODOS.md, report the exact error,",
                "do not treat it as missing, do not repair or replace it, and stop this TODO flow.",
            ].join(" "));
            expect(readFileSync(target(fx), "utf8")).toBe(malformed);
            expect(inspectTodos(target(fx)).status).toBe("invalid");
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("Ship completes only a proven item and rerun is a no-op", async () => {
        const fx = fixture("ship");
        const proven = addTodo(target(fx), {
            component: "Review",
            title: "Emit checkout audit event",
            what: "Emit one checkout audit event after a successful charge.",
            why: "Operations need the transaction trail.",
            context: "Confirmed fixed in src/checkout.ts and covered by checkout.test.ts.",
            effort: "S",
            priority: "P1",
            sourceKey: "review:checkout-audit:proven",
        });
        const uncertain = addTodo(target(fx), {
            component: "Review",
            title: "Investigate retry telemetry",
            what: "Determine whether retry telemetry covers every provider timeout.",
            why: "Current evidence covers only one provider.",
            context: "Uncertain release evidence; leave open.",
            effort: "M",
            priority: "P2",
            sourceKey: "review:retry-telemetry:uncertain",
        });
        annotateTodoFixed(target(fx), {
            id: proven.id,
            skill: "review",
            branch: "main",
            date: "2026-08-24",
        });
        const request = [
            "Read the shared backlog section and execute only Step 14 against the canonical TODOS.md.",
            `The shipped diff and tests prove the whole What for exact item ${proven.id}.`,
            `Evidence is insufficient for ${uncertain.id}; leave it open and unannotated.`,
            "Complete only the proven item with version 1.2.4 and UTC date 2026-08-24, then run stats.",
        ].join(" ");
        try {
            await runTodoScenario(fx, "ship-complete", request);
            const before = expectCanonical(fx);
            expect(before).toContain("**Completed:** v1.2.4 (2026-08-24)");
            expect(before.indexOf(uncertain.id)).toBeLessThan(before.indexOf("## Completed"));
            expect(todoStats(target(fx))).toMatchObject({open: 1, completed: 1});

            await runTodoScenario(fx, "ship-complete-rerun", request);
            expect(readFileSync(target(fx), "utf8")).toBe(before);
        } finally {
            fx.cleanup();
        }
    }, 960_000);

    test("P0 test triage writes every canonical field only after Add", async () => {
        const fx = fixture("implement");
        const expectedId = todoId("Tests", "implement:test-failure:recovery-timeout");
        try {
            const result = await runTodoScenario(fx, "implement-p0-triage", [
                "Execute only the unresolved-test triage Add/Skip branch after confirmed pre-existing failure triage.",
                "Ask the documented choice. The candidate fields are: component Tests; title Fix recovery timeout fixture;",
                "What: Make recovery-timeout.test.ts pass without retries.; Why: The release gate cannot distinguish a timeout from a regression.;",
                "Context: bun test recovery-timeout.test.ts fails at the 5000 ms boundary in test/recovery-timeout.test.ts:44.;",
                "Effort M; Priority P0; sourceKey implement:test-failure:recovery-timeout.",
            ].join(" "), (question) => option(question, /Add as P0|^Add\b/i));
            const body = expectCanonical(fx);
            for (const marker of [
                expectedId,
                "**What:** Make recovery-timeout.test.ts pass without retries.",
                "**Why:** The release gate cannot distinguish a timeout from a regression.",
                "**Context:** bun test recovery-timeout.test.ts fails at the 5000 ms boundary",
                "**Effort:** M",
                "**Priority:** P0",
            ]) {
                expect(body).toContain(marker);
            }
            expect(result.output).toContain(expectedId);
        } finally {
            fx.cleanup();
        }
    }, 480_000);
});
