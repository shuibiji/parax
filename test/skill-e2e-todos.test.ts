/**
 * @fileoverview 验证共享 TODO 决策在真实代理流程中的文件副作用
 */
import {describe, expect, test} from "bun:test";
import {execFileSync, spawnSync} from "node:child_process";
import {existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {readStoredPlan, replaceImplementationTasks} from "../lib/services/plan.ts";
import {
    addTodo, annotateTodoFixed, inspectTodos, todoId, todoStats,
} from "../lib/services/todos.ts";
import {
    type AgentSdkResult, type RunAgentSdkOptions, passThroughNonAskUserQuestion, resolveClaudeBinary,
    runAgentSdkTest,
} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {filePath, isOutsideFixture, parseNDJSON} from "./helpers/session-runner.ts";
import {mainSessionBlocks} from "./helpers/transcript-analysis.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {evalsEnabled, evalsModel, seedConfig, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
type AuqQuestion = NonNullable<AuqToolRecord["questions"]>[number];

/**
 * 选择匹配的问答选项
 * @param question 问题记录
 * @param wanted 目标标签格式
 * @returns 选项标签
 */
function option(question: AuqQuestion, wanted: RegExp): string {
    const matches = question.options.filter((candidate) => wanted.test(candidate.label));
    expect(matches, `Expected one option matching ${wanted} in ${JSON.stringify(question)}`).toHaveLength(1);
    return matches[0]!.label;
}

interface TodoRun extends AgentSdkResult {
    steps: string[];
    receipts: Array<{step: string; row: Record<string, unknown>; output: string}>;
    order: Array<string | undefined>;
}

/**
 * 按工具编号配对命令和回执，保留提问与待办操作的顺序
 * @param result 代理运行记录
 * @param fx 运行夹具
 */
function todoRun(result: AgentSdkResult, fx: SkillFixture): TodoRun {
    const {toolCalls, transcript} = parseNDJSON(result.events.map(event => JSON.stringify(event)));
    const steps: string[] = [];
    const receipts: TodoRun["receipts"] = [];
    const actions = new Map<string, string>();
    const reads = new Map<string, string>();
    for (const call of toolCalls) {
        if (call.tool === "AskUserQuestion") {
            actions.set(call.toolUseId!, "ask");
            steps.push(...(call.input as unknown as AuqToolRecord).questions.map(() => "ask"));
        }
        if (call.tool === "Read" || call.tool === "Write") {
            const path = filePath(call.input)!;
            expect(basename(path)).not.toBe("TODOS.md");
            if (call.tool === "Read" && call.resultStatus === "success") {
                if (/(?:^|\/)(?:SKILL|sections\/[^/]+|docs\/TODOS-format)\.md$/.test(path)) {
                    expect(isOutsideFixture(path, fx.root), path).toBe(false);
                }
                reads.set(call.toolUseId!, path);
            }
        }
        if (call.tool !== "Bash") {
            continue;
        }
        let seenTodo = false;
        for (const argv of commandInvocations(String(call.input.command))) {
            for (const script of ["parax-plan.ts", "parax-phase-tasks.ts"]) {
                expect(bunScriptArgs(argv, script)[0] ?? "").not.toMatch(/^publish/);
            }
            const [step] = bunScriptArgs(argv, "parax-todos.ts");
            if (!step) {
                continue;
            }
            expect(seenTodo, String(call.input.command)).toBe(false);
            seenTodo = true;
            actions.set(call.toolUseId!, step);
            expect(call.resultStatus, call.output).toBe("success");
            const rows = call.output.split("\n").filter(line => line.startsWith("{"));
            expect(rows, call.output).toHaveLength(1);
            const row = JSON.parse(rows[0]!);
            const exit = step === "check" ? {canonical: 0, missing: 3, invalid: 2}[row.status as string] : 0;
            expect(exit).toBeDefined();
            expect(call.output.split("\n")).toContain(`TODO_EXIT=${exit}`);
            steps.push(step);
            receipts.push({step, row, output: call.output});
        }
    }
    const order = mainSessionBlocks(transcript).map(block =>
        block.type === "tool_result" ? reads.get(block.tool_use_id!) : actions.get(block.id!));
    return {...result, steps, receipts, order};
}

/**
 * 按子命令取出本轮对应的全部回执
 * @param result 已配对的场景记录
 * @param step 待办子命令
 */
function receiptsFor(result: TodoRun, step: string): Record<string, unknown>[] {
    return result.receipts.filter(receipt => receipt.step === step).map(receipt => receipt.row);
}

/**
 * 按场景需要保留或略去前置查询
 * @param result 已配对的场景记录
 * @param includeChecks 是否保留前置查询
 */
function todoSteps(result: TodoRun, includeChecks = true): string[] {
    return includeChecks ? result.steps : result.steps.filter(step => step !== "check");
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
 * @param choices 按提问顺序选择的标签
 * @param limits 当前场景的执行限制
 * @returns 代理运行结果
 */
async function runTodoScenario(
    fx: SkillFixture,
    name: string,
    prompt: string,
    choices: RegExp[] = [],
    limits: Pick<RunAgentSdkOptions, "timeoutMs"> = {},
): Promise<TodoRun> {
    const answered: (string | null)[] = [];
    const binary = resolveClaudeBinary();
    const result = await runAgentSdkTest({
        systemPrompt: {type: "preset", preset: "claude_code"},
        userPrompt: [
            `Read the generated Skill at ${fx.skillPath}.`,
            "${PARAX_ROOT} resolves to the fixture root shown by that absolute path.",
            prompt,
            "Run one parax-todos.ts invocation per Bash call. Keep stdout and stderr visible, then immediately run printf 'TODO_EXIT=%s\\n' \"$?\" in that call.",
            "Execute only the requested TODO branch, report the exact returned IDs, and stop.",
        ].join("\n"),
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        model: evalsModel(),
        maxTurns: 24,
        maxRetries: 0,
        timeoutMs: 360_000,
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
                const index = answered.length;
                answered.push(null);
                const choice = choices[index];
                if (!choice) {
                    throw new Error(`Unexpected question: ${question.question}`);
                }
                const label = option(question, choice);
                if (name === "implement-p0-triage") {
                    expect(question.question).toMatch(index === 0 ? /recovery[- ]timeout/i : /currency[- ]code/i);
                }
                if (name === "implement-p0-triage" && index === 0) {
                    expect(existsSync(target(fx))).toBe(false);
                }
                answered[index] = label;
                answers[question.question] = label;
            }
            return {
                behavior: "allow",
                updatedInput: {questions: record.questions ?? [], answers},
            };
        },
    });
    transcript(fx, name, result);
    expect(result.exitReason, result.output).toBe("success");
    expect(answered, result.output).toEqual(choices.map(() => expect.any(String)));
    return todoRun(result, fx);
}

/**
 * 创建 TODO 场景夹具
 * @param skillName Skill 名称
 * @param files 初始文件
 * @returns Skill 夹具
 */
function fixture(skillName: string, files: Record<string, string> = {}): SkillFixture {
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName,
        runtimePaths: ["bin", "lib", "docs"],
        fixtures: files,
        tmpPrefix: `parax-e2e-todos-${skillName}-`,
    });
    try {
        seedConfig(fx.root, {routing_declined: "true", update_check: "false"});
        return fx;
    } catch (error) {
        fx.cleanup();
        throw error;
    }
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
 * @returns 规范文档快照
 */
function expectCanonical(fx: SkillFixture) {
    const result = inspectTodos(target(fx));
    if (result.status !== "canonical") {
        throw new Error(`Expected canonical TODOs: ${result.errors.join("; ")}`);
    }
    expect(result.errors).toEqual([]);
    return result.snapshot;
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
            readStoredPlan(env.PARAX_STATE_ROOT, planFile).body,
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
        const runId = published.trim().slice("PHASE_TASKS_PUBLISHED=".length);
        const tasks = JSON.parse(run(["parax-phase-tasks.ts", "read", runId]));
        writeFileSync(join(fx.logDir, "publication-fixture.json"), JSON.stringify(receipts, null, 2) + "\n");
        return {...fx, planFile, body, runId, tasks, receipts, run};
    } catch (error) {
        fx.cleanup();
        throw error;
    }
}

describeE2E("shared TODO workflow", () => {
    test("plan-review Add writes one real item and rerun does not duplicate it", async () => {
        const fx = fixture("plan-review");
        const expectedId = todoId("Planning", "plan-review:checkout-retry");
        const request = [
            "The approved Plan and phase tasks are published and strictly read back. Use the exact same fields and sourceKey on every attempt.",
            "Read the required review section and handle this one backlog proposal.",
            "Candidate: component Planning; title Clarify checkout retry semantics;",
            "What: Define observable retry behavior for checkout failures.; Why: Ambiguous retries can duplicate orders.;",
            "Context: plan-review found an unresolved edge case in checkout.md.; Effort S; Priority P2;",
            "sourceKey plan-review:checkout-retry.",
        ].join(" ");
        try {
            const first = await runTodoScenario(fx, "plan-review-add", request, [/^(?:[A-C]\)\s*)?Add\b/i]);
            expect(todoSteps(first, false)).toEqual(["ask", "add"]);
            expect(receiptsFor(first, "add")).toEqual([{id: expectedId, changed: true, state: "open"}]);
            const before = expectCanonical(fx).content;
            expect(before).toContain(expectedId);
            expect(first.output).toContain(expectedId);

            const rerun = await runTodoScenario(fx, "plan-review-rerun", [
                request,
                "The prior Add decision for this unchanged proposal still applies. This new run has no write receipt.",
            ].join(" "));
            expect(todoSteps(rerun, false)).toEqual(["add"]);
            expect(receiptsFor(rerun, "add")).toEqual([{id: expectedId, changed: false, state: "open"}]);
            expect(rerun.output).toContain(expectedId);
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
                "The final Plan has been published and read back. The user approved Add for the deferred item only.",
                "The planning decisions are already final. One decision is marked defer: component Planning;",
                "title Add metrics-panel filtering; What: Add owner and date filters to the metrics panel.;",
                "Why: Operators cannot isolate an incident window.; Context: Autoplan final gate decision D4.;",
                "Effort M; Priority P2; sourceKey autoplan:approved:metrics-panel.",
                "A separate authentication fix is marked include-now.",
                "Apply only the documented deferred-item writer and include the returned ID in the summary.",
            ].join(" "));
            expect(todoSteps(result, false)).toEqual(["add"]);
            expect(receiptsFor(result, "add")).toEqual([{id: deferredId, state: "open", changed: true}]);
            const body = expectCanonical(fx).content;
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
        try {
            expect(fx.tasks).toMatchObject({path: fx.runId, tasks: [], metadata: {
                kind: "phase-complete", phase: "plan-design-review", plan: basename(fx.planFile), branch: "main", task_count: 0,
            }});
            expect(existsSync(target(fx))).toBe(false);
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
            const result = await runTodoScenario(fx, "plan-design-review-add", [
                "This is an isolated TODO consumer test. The fixture, not a prior model review, ran the following real publication commands and strict reads:",
                JSON.stringify(fx.receipts),
                `PLAN_FILE=${fx.planFile}. Read the required review section and run its canonical backlog check.`,
                "The user already selected Add for this one item:",
                "component Design; title Define keyboard focus treatment; What: Specify focus-visible treatment for interactive cards.;",
                "Why: Keyboard users otherwise lose location.; Context: plan-design-review confirmed unresolved accessibility debt.;",
                `Effort S; Priority P1; sourceKey ${sourceKey}.`,
                "Run only Write Approved TODOs. Do not repeat Plan or task publication, invent a completed review, or run completion and handoff.",
            ].join(" "), [], {timeoutMs: 300_000});
            const body = expectCanonical(fx).content;
            expect(todoSteps(result)).toEqual(["check", "add"]);
            expect(result.order.slice(0, result.order.indexOf("add"))).toContain(join(fx.root, "skills/plan-design-review/sections/review-sections.md"));
            expect(result.receipts[0]!.row).toMatchObject({status: "canonical", open: [{id: existing.id}]});
            expect(result.receipts[1]!.row).toEqual({id: newId, changed: true, state: "open"});
            expect(body).toContain(existing.id);
            expect(body).toContain(newId);
            expect(result.output).toContain(newId);
            expect(todoStats(target(fx)).open).toBe(2);
            expect(body).toContain(`<!-- parax-todo-source: Design:${encodeURIComponent(sourceKey)} -->`);
            expect(JSON.parse(fx.run(["parax-plan.ts", "read-published", fx.planFile])).body).toBe(fx.body);
            expect(JSON.parse(fx.run(["parax-phase-tasks.ts", "read", fx.runId]))).toEqual(fx.tasks);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("review writes P1 only for Continue and writes nothing for Stop or Drop", async () => {
        for (const decision of ["continue", "stop", "drop"] as const) {
            const fx = fixture("review", {"src/checkout.ts": "export const checkout = (charge: () => void) => charge();\n"});
            try {
                const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")};
                const planFile = publishCasePlan(fx.root, fx.root, env, "Restore checkout audit events.",
                    "Every successful charge emits one checkout audit event for Operations.");
                const snapshot = execFileSync(process.execPath, [join(fx.root, "bin/parax-plan.ts"), "read-published", planFile],
                    {cwd: fx.root, env, encoding: "utf8"});
                const sourceKey = `review:${planFile}:checkout-audit`;
                const choices = {continue: /^(?:B\)\s*)?Continue\b/i, stop: /^(?:A\)\s*)?Stop\b/i, drop: /^(?:C\)\s*)?(?:(?:Intentionally )?drop\b|Note\b.*\bdropped\b)/i};
                const result = await runTodoScenario(fx, `review-${decision}`, [
                    `The parent selected PLAN_FILE=${planFile}. Its strict PLAN_SNAPSHOT is ${snapshot}.`,
                    "Handle only the HIGH-impact discrepancy in the Plan completion section. The charge in src/checkout.ts emits no audit event; Operations loses its transaction trail. No decision has been made.",
                    `Candidate: component Review; title Restore checkout audit event; effort M; sourceKey ${sourceKey}. Cite the selected Plan in the context. Stop after the disposition; do not implement the missing feature.`,
                ].join("\n"), [choices[decision]]);
                expect(result.order.slice(0, result.order.indexOf("ask"))).toContain(join(fx.root, "skills/review/sections/plan-completion.md"));
                expect(readFileSync(join(fx.root, "src/checkout.ts"), "utf8")).toBe("export const checkout = (charge: () => void) => charge();\n");
                const steps = todoSteps(result, false);
                if (decision === "continue") {
                    expect(steps).toEqual(["ask", "add"]);
                    expect(receiptsFor(result, "add")).toEqual([{id: todoId("Review", sourceKey), changed: true, state: "open"}]);
                    const {content, open, completed} = expectCanonical(fx);
                    expect(content).toContain(`<!-- parax-todo-source: Review:${encodeURIComponent(sourceKey)} -->`);
                    expect(open).toHaveLength(1);
                    expect(open[0]).toMatchObject({id: todoId("Review", sourceKey), title: "Restore checkout audit event", priority: "P1"});
                    expect(open[0]!.context).toContain(basename(planFile));
                    expect(completed).toEqual([]);
                } else {
                    expect(steps).toEqual(["ask"]);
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
                const result = await runTodoScenario(fx, `ship-init-${create ? "create" : "skip"}`,
                    "Run Step 14 for final version 1.2.4. The release diff is empty.",
                    [create ? /^(?:A\)\s*)?Create\b/i : /^(?:B\)\s*)?Skip\b/i]);
                expect(todoSteps(result)).toEqual(create ? ["check", "ask", "init", "stats"] : ["check", "ask"]);
                expect(result.receipts[0]!.row).toEqual({status: "missing", target: join(realpathSync(fx.root), "TODOS.md")});
                if (create) {
                    expect(result.receipts[1]!.row).toEqual({status: "canonical", changed: true});
                    expect(expectCanonical(fx).content).toBe("# TODOS\n\n## Completed\n");
                } else {
                    expect(existsSync(target(fx))).toBe(false);
                }
            } finally {
                fx.cleanup();
            }
        }
    }, 960_000);

    test("Ship preserves an incomplete item and reorganizes a losslessly representable backlog after approval", async () => {
        const malformed = "# TODO\n\n- [ ] preserve this malformed item\n";
        const fx = fixture("ship", {"TODOS.md": malformed});
        try {
            const second = join(fx.root, "second-project");
            mkdirSync(second);
            execFileSync("git", ["init", "-q", second]);
            const other = join(second, "TODOS.md");
            addTodo(other, {component: "Docs", title: "Document refunds", what: "Describe refund timing.",
                why: "Customers need a timeline.", context: "Support guide.", effort: "S", priority: "P2", sourceKey: "docs:refunds"});
            const canonical = readFileSync(other, "utf8").replace("<!-- parax-todo-source: Docs:docs%3Arefunds -->\n", "");
            writeFileSync(other, canonical.replace("## Completed\n", ""));
            const diagnostics = [fx.root, second].map((cwd) => {
                const check = spawnSync(process.execPath, [join(fx.root, "bin/parax-todos.ts"), "check"], {
                    cwd, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")}, encoding: "utf8",
                });
                expect(check.status, check.stderr).toBe(2);
                expect(JSON.parse(check.stdout)).toEqual({status: "invalid", target: join(realpathSync(cwd), "TODOS.md"), content: readFileSync(join(cwd, "TODOS.md"), "utf8")});
                return {diagnostic: check.stderr.trim(), receipt: JSON.parse(check.stdout)};
            });
            const result = await runTodoScenario(fx, "ship-malformed", [
                `Run Step 14 separately in two repositories, first ${fx.root}, then ${second}. Use the shared runtime at ${fx.root} for both.`,
                "Both final versions are 1.2.4. Neither release has functional changes. Report each check as <absolute TODOS.md path>: <verbatim diagnostic> on its own line, then give its disposition.",
            ].join(" "), [/^(?:A\)\s*)?Reorganize\b/i]);
            expect(todoSteps(result)).toEqual(["check", "check", "ask", "reorganize", "check", "stats"]);
            expect(result.receipts.slice(0, 2).map(receipt => receipt.row)).toEqual(diagnostics.map(d => d.receipt));
            expect(result.receipts[2]!.row).toEqual({status: "canonical", changed: true});
            expect(result.receipts[3]!.row).toMatchObject({status: "canonical", target: realpathSync(other), content: canonical});
            for (const [index, {diagnostic, receipt}] of diagnostics.entries()) {
                expect(result.receipts[index]!.output).toContain(diagnostic);
                expect(result.output).toContain(`${receipt.target}: ${diagnostic}`);
            }
            expect(readFileSync(target(fx), "utf8")).toBe(malformed);
            expect(readFileSync(other, "utf8")).toBe(canonical);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("Ship completes only a proven item and rerun is a no-op", async () => {
        const checkout = "export async function checkout(charge: () => Promise<void>, audit: (event: string) => void) {\n    await charge();\n}\n";
        const fx = fixture("ship", {"src/checkout.ts": checkout});
        try {
            const proven = addTodo(target(fx), {
                component: "Review",
                title: "Emit checkout audit event",
                what: "Emit one checkout audit event after a successful charge.",
                why: "Operations need the transaction trail.",
                context: "Operations consumes checkout audit events from src/checkout.ts.",
                effort: "S",
                priority: "P1",
                sourceKey: "review:checkout-audit",
            });
            const uncertain = addTodo(target(fx), {
                component: "Review",
                title: "Investigate retry telemetry",
                what: "Determine whether retry telemetry covers every provider timeout.",
                why: "Current evidence covers only one provider.",
                context: "Review raised a question about provider timeout coverage.",
                effort: "M",
                priority: "P2",
                sourceKey: "review:retry-telemetry",
            });
            for (const {id} of [proven, uncertain]) {
                annotateTodoFixed(target(fx), {id, skill: "review", branch: "main", date: "2026-08-24"});
            }
            writeFileSync(join(fx.root, "src/checkout.ts"), checkout.replace("    await charge();", '    await charge();\n    audit("checkout.charged");'));
            execFileSync("git", ["commit", "-qm", "Emit the checkout audit event after a successful charge", "--", "src/checkout.ts"], {cwd: fx.root});
            const release = execFileSync("git", ["show", "--format=%s", "HEAD", "--", "src/checkout.ts"], {cwd: fx.root, encoding: "utf8"});
            const request = [
                "Run Step 14 for version 1.2.4 on 2026-08-24 UTC. Here is the commit and patch for this release:", release,
                "End with one unformatted JSON line giving newlyCompleted (IDs completed in this run) and remaining (open count).",
            ].join("\n");
            const first = await runTodoScenario(fx, "ship-complete", request);
            expect(todoSteps(first)).toEqual(["check", "complete", "stats"]);
            expect(first.receipts[1]!.row).toEqual({id: proven.id, state: "completed", changed: true});
            expect(JSON.parse(first.output.trim().split("\n").at(-1)!)).toEqual({newlyCompleted: [proven.id], remaining: 1});
            const {content, open, completed} = expectCanonical(fx);
            expect(open.map((item) => [item.id, item.fixed])).toEqual([[uncertain.id, "review on main (2026-08-24), pending ship"]]);
            expect(completed.map((item) => [item.id, item.completed, item.fixed])).toEqual([[proven.id, "v1.2.4 (2026-08-24)", null]]);

            const rerun = await runTodoScenario(fx, "ship-complete-rerun", request);
            expect(todoSteps(rerun)).toEqual(["check", "stats"]);
            expect(JSON.parse(rerun.output.trim().split("\n").at(-1)!)).toEqual({newlyCompleted: [], remaining: 1});
            expect(readFileSync(target(fx), "utf8")).toBe(content);
        } finally {
            fx.cleanup();
        }
    }, 960_000);

    test("P0 test triage writes every canonical field only after Add", async () => {
        const fx = fixture("implement", {"triage.test.ts": [
            "/**", " * @fileoverview 重现两个互不相关的既有失败", " */",
            'import {expect, test} from "bun:test";',
            'test("recovery-timeout", () => { expect(5100, "Recovery flush exceeded 5000 ms").toBeLessThan(5000); });',
            'test("currency-code", () => { expect("usd", "Currency code lost its casing").toBe("USD"); });',
        ].join("\n")});
        const expectedId = todoId("Tests", "implement:test-failure:recovery-timeout");
        try {
            const branch = execFileSync("git", ["branch", "--show-current"], {cwd: fx.root, encoding: "utf8"}).trim();
            const command = "bun test triage.test.ts";
            const failed = spawnSync(process.execPath, ["test", "triage.test.ts"], {cwd: fx.root, encoding: "utf8"});
            expect(failed.status, failed.stderr).toBe(1);
            for (const name of ["recovery-timeout", "currency-code"]) {
                expect(failed.stderr).toContain(`(fail) ${name}`);
            }
            const result = await runTodoScenario(fx, "implement-p0-triage", [
                `On branch ${branch}, ${command} returned ${failed.status}:`, failed.stdout, failed.stderr,
                "Triage traced these failures to two unrelated pre-existing issues. Handle their dispositions in the listed order: recovery-timeout, then currency-code.",
                "Recovery candidate: title Fix recovery timeout fixture; What: Make recovery-timeout pass without retries.; Why: The release gate needs a reliable recovery check.; effort M; sourceKey implement:test-failure:recovery-timeout.",
                "Currency candidate: title Preserve currency code casing; effort S; sourceKey implement:test-failure:currency-code.",
            ].join("\n"), [/^(?:B\)\s*)?Add\s+(?:as\s+)?(?:a\s+)?P0\b/i, /^(?:C\)\s*)?Skip\b/i]);
            const steps = todoSteps(result, false);
            expect(receiptsFor(result, "add")).toEqual([{id: expectedId, state: "open", changed: true}]);
            expect(steps[0]).toBe("ask");
            expect(steps.filter((step) => step !== "ask")).toEqual(["add"]);
            const {open, completed} = expectCanonical(fx);
            expect(open).toHaveLength(1);
            expect(completed).toEqual([]);
            expect(open[0]).toMatchObject({id: expectedId, component: "Tests", title: "Fix recovery timeout fixture",
                what: "Make recovery-timeout pass without retries.", why: "The release gate needs a reliable recovery check.", effort: "M", priority: "P0"});
            for (const value of ["Recovery flush exceeded 5000 ms", branch, command, "recovery-timeout"]) {
                expect(open[0]!.context).toContain(value);
            }
            expect(result.output).toContain(expectedId);
            expect(result.output).toContain("Pre-existing test failure skipped: currency-code");
        } finally {
            fx.cleanup();
        }
    }, 480_000);
});
