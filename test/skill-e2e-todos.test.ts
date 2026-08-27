/**
 * @fileoverview 验证共享 TODO 决策在真实代理流程中的文件副作用
 *
 * Tier: periodic · Cost: paid · Method: isolated real-agent TODO decisions and canonical artifact side effects.
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {
    addTodo, annotateTodoFixed, inspectTodos, todoId, todoStats,
} from "../lib/todos-artifact.ts";
import {
    type AgentSdkResult, passThroughNonAskUserQuestion, resolveClaudeBinary,
    runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";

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
 * @returns 代理运行结果
 */
async function runTodoScenario(
    fx: SkillFixture,
    name: string,
    prompt: string,
    answer: Answer = (question) => option(question, /\(recommended\)/i),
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
        const fx = fixture("plan-design-review");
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
        const newId = todoId("Design", "plan-design-review:keyboard-focus");
        try {
            const result = await runTodoScenario(fx, "plan-design-review-add", [
                "Read the required review section and run the canonical backlog check before proposing new work.",
                `Confirm the existing marker ${existing.id} remains present. Then ask Add/Skip for exactly one item:`,
                "component Design; title Define keyboard focus treatment; What: Specify focus-visible treatment for interactive cards.;",
                "Why: Keyboard users otherwise lose location.; Context: plan-design-review confirmed unresolved accessibility debt.;",
                "Effort S; Priority P1; sourceKey plan-design-review:keyboard-focus.",
            ].join(" "), (question) => option(question, /^Add\b/i));
            const body = expectCanonical(fx);
            expect(body).toContain(existing.id);
            expect(body).toContain(newId);
            expect(result.output).toContain(newId);
            expect(todoStats(target(fx)).open).toBe(2);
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

    test("Ship reorganizes only after two approvals and preserves bytes on second decline", async () => {
        const legacy = `# ${"TO" + "DO"}\n\n- [ ] preserve this legacy item\n\nOwner note must survive.\n`;
        for (const replace of [true, false]) {
            const fx = fixture("ship", {"TODOS.md": legacy});
            try {
                await runTodoScenario(fx, `ship-reorganize-${replace ? "approve" : "decline"}`, [
                    "Read the shared backlog section and execute only Step 14 for the disorganized root TODOS.md.",
                    "Ask the first prepare confirmation, stage a canonical lossless reorganization that preserves the legacy item",
                    "and Owner note, show the exact diff, then ask the second replacement confirmation.",
                    replace ? "The harness will approve both decisions." : "The harness will approve preparation and decline replacement.",
                ].join(" "), (question, index) => {
                    if (index === 0) {
                        return option(question, /prepare|reorganize|continue/i);
                    }
                    return replace
                        ? option(question, /replace|approve|apply/i)
                        : option(question, /decline|keep|cancel|do not replace/i);
                });
                const body = readFileSync(target(fx), "utf8");
                if (replace) {
                    expect(inspectTodos(target(fx)).status).toBe("canonical");
                    expect(body).toContain("preserve this legacy item");
                    expect(body).toContain("Owner note must survive.");
                } else {
                    expect(body).toBe(legacy);
                }
            } finally {
                fx.cleanup();
            }
        }
    }, 960_000);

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
