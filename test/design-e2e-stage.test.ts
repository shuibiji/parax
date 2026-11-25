/**
 * @fileoverview 验证设计短流程的阶段预算、结果交接与看板反馈
 */
import {expect, spyOn, test} from "bun:test";
import ts from "typescript";
import * as sdkRunner from "./helpers/agent-sdk-runner.ts";
import {hermeticChildEnv} from "./helpers/hermetic-env.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {parseNDJSON} from "./helpers/session-runner.ts";
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {generateDesignBoardHtml} from "../lib/design-board.ts";
import {createDesignDaemonRuntime} from "../lib/design-daemon.ts";
import {designCodexCapture, designCheckInput, designCommandArgs, designCommands, designJsonValues, answerDesignBoard, assertDesignCheckOverlap, assertDesignLearning, designImageBackend, designStageHandoff, renderDesignPreviews, runDesignStage} from "./helpers/design-e2e-stage.ts";

import {setupSkillFixture} from "./helpers/e2e-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64");

test("image substitute preserves exact paths and failure labels through the production wrapper", async () => {
    const root = mkdtempSync(join(tmpdir(), "design-stage-image-"));
    try {
        const sources = await renderDesignPreviews(root, {
            A: '<html lang="en"><body style="background:#ffffff;color:#163044"><h1>Sample queue</h1><button>Reconnect NR-204</button></body></html>',
            C: '<html lang="en"><body style="background:#163044;color:#ffffff"><h1>Instrument connection</h1><p>NR-204 is offline</p><button>Reconnect</button></body></html>',
        });
        expect(readFileSync(sources.A!)).not.toEqual(readFileSync(sources.C!));
        const backend = designImageBackend(root, sources, "B");
        const env = {...process.env, ...backend.env, HOME: root, PARAX_STATE_ROOT: join(root, "state"), TMPDIR: root};
        for (const label of ["A", "B", "C"]) {
            const target = join(root, `variant-${label}.png`);
            const result = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-design.ts"), "imagegen", "--brief", "Keep source content and make recovery clearer.", "--output", target],
                {cwd: root, env, stdout: "pipe", stderr: "pipe"});
            if (label === "B") {
                expect(result.exitCode).not.toBe(0);
                expect(existsSync(target)).toBe(false);
            } else {
                expect(result.exitCode, result.stdout.toString() + result.stderr.toString()).toBe(0);
                expect(readFileSync(target)).toEqual(readFileSync(sources[label]!));
            }
        }
        const requests = readFileSync(backend.capture, "utf8").trim().split("\n").map((line) => JSON.parse(line));
        expect(requests.map((request) => request.target)).toEqual(["A", "B", "C"].map((label) => join(root, `variant-${label}.png`)));
        expect(requests.every((request) => request.prompt.includes("Keep source content"))).toBe(true);
        const url = "http://127.0.0.1:12345/boards/fixture/";
        const opened = Bun.spawnSync([process.platform === "darwin" ? "open" : "xdg-open", url], {cwd: root, env});
        expect(opened.exitCode).toBe(0);
        expect(JSON.parse(readFileSync(backend.opened, "utf8"))).toBe(url);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
}, 30_000);

test.each([false, true])("Board answer writes actual feedback with retained A/C labels, regeneration=%s", async (regenerate) => {
    const root = mkdtempSync(join(tmpdir(), "design-stage-board-"));
    const runtime = createDesignDaemonRuntime({runtimeVersion: "test"});
    const server = Bun.serve({hostname: "127.0.0.1", port: 0, fetch: runtime.fetch});
    try {
        const labels = ["A", "C"];
        const images = labels.map((label) => {
            const path = join(root, `variant-${label}.png`);
            writeFileSync(path, PNG);
            return path;
        });
        const html = join(root, "design-board.html");
        writeFileSync(html, generateDesignBoardHtml(images));
        const response = await fetch(`http://127.0.0.1:${server.port}/api/boards`, {
            method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({html}),
        });
        expect(response.status).toBe(200);
        const board = await response.json() as {url: string};
        await answerDesignBoard({questions: [{header: "Design", question: `Review [Board](${board.url})`,
            options: [{label: "Submitted", description: "Feedback is submitted"}, {label: "Wait", description: "Keep waiting"}]}]}, labels, regenerate);
        const feedback = JSON.parse(readFileSync(join(root, regenerate ? "feedback-pending.json" : "feedback.json"), "utf8"));
        expect(Object.keys(feedback.ratings)).toEqual(labels);
        if (regenerate) {
            expect(feedback.regenerateAction).toContain("20px");
            expect(existsSync(join(root, "approved.json"))).toBe(false);
        } else {
            expect(feedback.preferred).toBe("C");
            expect(feedback.ratings.C).toBe(5);
        }
    } finally {
        server.stop(true);
        rmSync(root, {recursive: true, force: true});
    }
}, 30_000);


test("Learning completion verifies recorded keys and explicit no-write statements", () => {
    const fx = setupSkillFixture({repoRoot: ROOT, skillName: "design-shotgun", runtimePaths: ["bin", "lib"], tmpPrefix: "design-stage-learning-"});
    const env = {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, "state"), TMPDIR: fx.root};
    try {
        for (const output of [
            "No durable non-generic insight met the Learning capture bar.",
            "**No Learning keys recorded.** Nothing met the durable, non-generic, “would save a future session 5+ minutes” capture bar.",
            "Learning: none. The existing Plan already retains the requirement-specific decision.",
        ]) {
            assertDesignLearning({...fx, env}, {result: {output}, calls: []});
        }
        for (const output of [
            "Learning saved.",
            "No issues remain. A durable learning was saved.",
            "No issues remain\nA durable learning was saved.",
        ]) {
            expect(() => assertDesignLearning({...fx, env}, {result: {output}, calls: []})).toThrow();
        }
        const input = {type: "preference", key: "recovery-beside-sample", insight: "Keep sample recovery beside the selected row so operators do not lose its evidence.", confidence: 10, source: "user-stated", skill: "design-shotgun"};
        const logged = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-learning.ts"), "log"],
            {cwd: fx.root, env: {...process.env, ...env}, stdin: new Blob([JSON.stringify(input)]), stdout: "pipe", stderr: "pipe"});
        expect(logged.exitCode, logged.stderr.toString()).toBe(0);
        const stage = {result: {output: "Learning captured: recovery-beside-sample."}, calls: [{tool: "Bash", input: {command: `bun ${fx.root}/bin/parax-learning.ts log`}, resultStatus: "success" as const, output: ""}]};
        assertDesignLearning({...fx, env}, stage);
        expect(() => assertDesignLearning({...fx, env}, {...stage, calls: [{...stage.calls[0]!, resultStatus: "error", output: "learning: invalid JSON"}]})).toThrow();
    } finally {
        fx.cleanup();
    }
});


test("stage handoff preserves actual staged input and failed writes without inventing success", () => {
    const events = JSON.parse(JSON.stringify([
        {type: "assistant", message: {content: [{type: "tool_use", id: "write-input", name: "Write",
            input: {file_path: "/fixture/state/tmp/input.json", content: '{"spacing":"36px"}'}}]}},
        {type: "user", message: {content: [{type: "tool_result", tool_use_id: "write-input", content: "File written"}]}},
        {type: "assistant", message: {content: [{type: "tool_use", id: "failed-input", name: "Write",
            input: {file_path: "/fixture/state/tmp/failed.json", content: "invalid"}}]}},
        {type: "user", message: {content: [{type: "tool_result", tool_use_id: "failed-input", is_error: true, content: "Write failed"}]}},
    ]));
    const handoff = JSON.parse(designStageHandoff({events, output: "Final confirmation pending."}));
    expect(handoff.output).toBe("Final confirmation pending.");
    expect(handoff.results).toHaveLength(2);
    expect(handoff.results[0]).toMatchObject({tool: "Write", status: "success",
        input: {file_path: "/fixture/state/tmp/input.json", content: '{"spacing":"36px"}'}});
    expect(handoff.results[1]).toMatchObject({tool: "Write", status: "error", output: "Write failed"});
});


test.each(["success", "error", "missing"] as const)("stage handoff preserves both independent results with status %s", (status) => {
    const input = {prompt: "Review the complete queue proposal", run_in_background: false};
    const agentText = status === "error" ? "Independent suggestion failed" : "Keep recovery beside the selected row.\nDo not move focus after reconnection.";
    const codexText = status === "error" ? "Codex suggestion failed" : "Preserve the row evidence.\nShow the connection state beside recovery.";
    const events = JSON.parse(JSON.stringify([
        {type: "assistant", message: {content: [
            {type: "tool_use", id: "agent", name: "Agent", input},
            {type: "tool_use", id: "codex", name: "Bash", input: {command: "codex exec -s read-only"}},
        ]}},
        ...(status === "missing" ? [] : [{type: "user", message: {content: [
            {type: "tool_result", tool_use_id: "agent", is_error: status === "error", content: [{type: "text", text: agentText}]},
            {type: "tool_result", tool_use_id: "codex", is_error: status === "error", content: codexText},
        ]}}]),
    ]));
    const handoff = JSON.parse(designStageHandoff({events, output: "Stopped before synthesis."}));
    expect(handoff.output).toBe("Stopped before synthesis.");
    expect(handoff.results).toEqual([
        {tool: "Agent", input, status, output: status === "missing" ? "" : agentText},
        {tool: "Bash", input: {command: "codex exec -s read-only"}, status, output: status === "missing" ? "" : codexText},
    ]);
});


test.each([
    {name: "default stage", timing: {}, timeoutMs: 300_000, responseIdleTimeoutMs: 90_000},
    {name: "PDR visual generation", timing: {timeoutMs: 600_000}, timeoutMs: 600_000, responseIdleTimeoutMs: 90_000},
    {name: "Consultation root rendering", timing: {responseIdleTimeoutMs: 300_000}, timeoutMs: 300_000, responseIdleTimeoutMs: 300_000},
    {name: "deferred publication", timing: {maxTurns: 32}, maxTurns: 32, timeoutMs: 300_000, responseIdleTimeoutMs: 90_000},
])("stage timing forwards $name without invoking a model", async ({timing, timeoutMs, responseIdleTimeoutMs, maxTurns = 28}) => {
    const stopped = new Error("Free budget verification does not invoke a model");
    const run = spyOn(sdkRunner, "runAgentSdkTest").mockRejectedValue(stopped);
    const root = tmpdir();
    try {
        await expect(runDesignStage({root, skillPath: join(root, "SKILL.md"), logDir: root, env: {}},
            "timing", "Actual prior result remains unchanged.", () => "Stop", false, timing)).rejects.toBe(stopped);
        expect(run).toHaveBeenCalledTimes(1);
        const options = run.mock.calls[0]![0];
        expect(options).toMatchObject({timeoutMs, responseIdleTimeoutMs, maxTurns, maxRetries: 0,
            strictMcpConfig: true, disallowedTools: ["Agent"]});
        expect(options.userPrompt).toContain("Actual prior result remains unchanged.");
        expect(options.userPrompt).toContain(`Keep project discovery and file inspection inside ${root}; do not search parent directories for missing project inputs.`);
    } finally {
        run.mockRestore();
    }
});

test("stage limits override only the intended stages and fit their outer tests", () => {
    const overrides: Array<{file: string; stage: string; timing: string}> = [];
    const stages: string[] = [];
    for (const file of ["skill-e2e-plan-design-review.test.ts", "skill-e2e-design-consultation.test.ts", "skill-e2e-design-shotgun.test.ts"]) {
        const source = ts.createSourceFile(file, readFileSync(join(import.meta.dir, file), "utf8"), ts.ScriptTarget.Latest, true);
        /**
         * 收集实际阶段调用的预算实参
         * @param node 当前语法节点
         */
        function visit(node: ts.Node): void {
            if (ts.isCallExpression(node) && node.expression.getText(source) === "runDesignStage") {
                const stage = node.arguments[1]!.getText(source);
                stages.push(stage);
                if (node.arguments[5]) {
                    overrides.push({file, stage, timing: node.arguments[5].getText(source)});
                }
            }
            ts.forEachChild(node, visit);
        }
        visit(source);
    }
    expect(stages).toContain('"visual-generation"');
    expect(stages).toContain("name");
    expect(overrides).toEqual([
        {file: "skill-e2e-plan-design-review.test.ts", stage: '"deferred-publication"', timing: "{maxTurns: 32}"},
        {file: "skill-e2e-design-consultation.test.ts", stage: "name", timing: "{responseIdleTimeoutMs: 300_000}"},
        {file: "skill-e2e-design-consultation.test.ts", stage: '"advice-dispatch"', timing: "{responseIdleTimeoutMs: 300_000}"},
    ]);
    const pdr = readFileSync(join(import.meta.dir, "skill-e2e-plan-design-review.test.ts"), "utf8");
    const consultation = readFileSync(join(import.meta.dir, "skill-e2e-design-consultation.test.ts"), "utf8");
    expect(pdr).toContain("}, 300_000 + 90_000 + 60_000);");
    expect(consultation.match(/}, 3 \* 300_000 \+ 90_000 \+ 60_000\);/g)).toHaveLength(2);
});


test("deferred review finishes before publication and forwards returned evidence without a model", async () => {
    const source = ts.createSourceFile("pdr.ts", readFileSync(join(import.meta.dir, "skill-e2e-plan-design-review.test.ts"), "utf8"), ts.ScriptTarget.Latest, true);
    let scenario: ts.CallExpression | undefined;
    /**
     * 找到延后事项的实际测试入口
     * @param node 当前语法节点
     */
    function visit(node: ts.Node): void {
        if (ts.isCallExpression(node) && node.expression.getText(source) === "test" &&
            node.arguments[0] && ts.isStringLiteral(node.arguments[0]) &&
            node.arguments[0].text === "an accepted deferred recovery item reaches TODO publication after actual Plan and tasks") {
            scenario = node;
        }
        ts.forEachChild(node, visit);
    }
    visit(source);
    expect(scenario).toBeDefined();
    const callback = scenario!.arguments[1]!;
    expect(ts.isArrowFunction(callback)).toBe(true);
    const stages: ts.VariableStatement[] = [];
    /**
     * 提取被测入口中的两段调用，保留真实提示和交接表达式
     * @param node 当前语法节点
     */
    function collect(node: ts.Node): void {
        if (ts.isVariableStatement(node) && node.declarationList.declarations.some((declaration) =>
            ["remaining", "completion"].includes(declaration.name.getText(source)))) {
            stages.push(node);
        }
        ts.forEachChild(node, collect);
    }
    collect(callback);
    expect(stages.map((node) => node.declarationList.declarations[0]!.name.getText(source))).toEqual(["remaining", "completion"]);
    expect(scenario!.arguments[2]!.getText(source)).toBe("3 * 300_000 + 540_000 + 60_000");
    const returned = {output: "Synthetic completed pass evidence; not model-quality evidence.", events: []};
    const entry = {result: {output: "Synthetic actual assessment result.", events: []}};
    const reviewed = {result: {output: "Synthetic answered Pass 2.", events: JSON.parse(JSON.stringify([
        {type: "assistant", message: {content: [{type: "tool_use", id: "defer", name: "AskUserQuestion", input: {questions: []}}]}},
        {type: "user", message: {content: [{type: "tool_result", tool_use_id: "defer", content: "Add to TODOS.md"}]}},
    ]))}};
    let finished = false;
    const seen: string[] = [];
    /**
     * 只替换模型执行，检查实际提示是否消费已返回的前段结果
     * @param args 实际阶段调用的全部参数
     */
    async function run(...args: Parameters<typeof runDesignStage>) {
        const [, name, prompt] = args;
        expect(args).toHaveLength(name === "deferred-publication" ? 6 : 4);
        seen.push(name);
        expect(prompt).toContain(designStageHandoff(entry.result));
        expect(prompt).toContain(designStageHandoff(reviewed.result));
        if (name === "deferred-remaining-passes") {
            expect(finished).toBe(false);
            expect(prompt).toContain("Stop before Phase 5");
            await Promise.resolve();
            finished = true;
            return {result: returned};
        }
        expect(name).toBe("deferred-publication");
        expect(args[4]).toBe(false);
        expect(args[5]).toEqual({maxTurns: 32});
        expect(finished).toBe(true);
        expect(prompt).toContain(designStageHandoff(returned));
        expect(prompt).toContain("Start at Phase 5");
        return {result: {output: "Synthetic publication stop.", events: []}};
    }
    const body = ts.transpileModule(stages.map((node) => node.getText(source)).join("\n"), {compilerOptions: {target: ts.ScriptTarget.ESNext}}).outputText;
    const execute = new Function("runDesignStage", "artifactObservability", "fx", "entry", "reviewed", "designStageHandoff", "expect",
        `return (async () => {${body}})();`);
    await execute(run, () => "Synthetic observability.", {planFile: "/fixture/plan.md", planTemp: "/fixture/revision.md"}, entry, reviewed, designStageHandoff, expect);
    expect(seen).toEqual(["deferred-remaining-passes", "deferred-publication"]);
});


test.each(["overlap", "serial execution", "requests only", "missing completion", "unrelated task", "foreground Agent", "background Codex"] as const)(
    "independent check execution requires native background dispatch and overlap with %s", (mode) => {
        const checks = [
            {tool: "Bash", toolUseId: "codex", input: {command: "codex exec -s read-only", run_in_background: false}, resultStatus: "success" as const, output: "Synthetic Codex suggestion."},
            {tool: "Agent", toolUseId: "agent", input: {prompt: "Synthetic independent input.", run_in_background: true}, resultStatus: "success" as const, output: "Synthetic Agent suggestion."},
        ];
        const requests = {type: "assistant", message: {content: checks.map((check) =>
            ({type: "tool_use", id: check.toolUseId, name: check.tool, input: check.input}))}};
        const starts = checks.map((check) => ({type: "system", subtype: "task_started", task_id: `task-${check.toolUseId}`, tool_use_id: check.toolUseId}));
        const ends = starts.map((start) => ({...start, subtype: "task_notification", status: "completed"}));
        const results = checks.map((check) => ({type: "user", message: {content:
            [{type: "tool_result", tool_use_id: check.toolUseId, content: check.output}]}}));
        let sequence = [requests, starts[0], starts[1], ends[0], results[0], ends[1], results[1]];
        if (mode === "serial execution") {
            sequence = [requests, starts[0], ends[0], results[0], starts[1], ends[1], results[1]];
        } else if (mode === "requests only") {
            sequence = [requests, ...results];
        } else if (mode === "missing completion") {
            sequence = [requests, ...starts, ends[0], ...results];
        } else if (mode === "unrelated task") {
            sequence = [requests, starts[0], {...starts[1]!, tool_use_id: "unrelated"}, ...ends, ...results];
        } else if (mode === "foreground Agent") {
            checks[1]!.input.run_in_background = false;
        } else if (mode === "background Codex") {
            checks[0]!.input.run_in_background = true;
        }
        const events = JSON.parse(JSON.stringify(sequence));
        if (mode === "overlap") {
            assertDesignCheckOverlap(events, checks);
        } else {
            expect(() => assertDesignCheckOverlap(events, checks)).toThrow();
        }
    });

test.each([
    ["skill-e2e-plan-design-review.test.ts", ["result.events", "[calls[codex]!, calls[agent]!]"]],
    ["skill-e2e-design-consultation.test.ts", ["advice.result.events", "dispatched"]],
] as const)("independent check overlap guard consumes actual calls in %s", (file, args) => {
    const source = ts.createSourceFile(file, readFileSync(join(import.meta.dir, file), "utf8"), ts.ScriptTarget.Latest, true);
    const calls: string[][] = [];
    /**
     * 收集实际检查入口传给生命周期守卫的参数
     * @param node 当前语法节点
     */
    function visit(node: ts.Node): void {
        if (ts.isCallExpression(node) && node.expression.getText(source) === "assertDesignCheckOverlap") {
            calls.push(node.arguments.map((argument) => argument.getText(source)));
        }
        ts.forEachChild(node, visit);
    }
    visit(source);
    expect(calls).toEqual([[...args]]);
});


test.each(["complete", "default background", "launch only", "missing start", "wrong task", "wrong parent", "failed task", "shortened summary", "intermediate text"] as const)(
    "background handoff uses the completed Agent public output with %s", async (mode) => {
        const text = "Synthetic final suggestion.\nPreserve the complete selected-row recovery constraints.";
        const input = mode === "default background" ? {prompt: "Synthetic complete context"} :
            {prompt: "Synthetic complete context", run_in_background: true};
        const request = {type: "assistant", message: {content: [{type: "tool_use", id: "agent", name: "Agent", input}]}};
        const start = {type: "system", subtype: "task_started", task_id: "task-agent", tool_use_id: "agent"};
        const receipt = {type: "user", tool_use_result: {status: "async_launched", agentId: "task-agent"},
            message: {content: [{type: "tool_result", tool_use_id: "agent", content: "Agent launched successfully"}]}};
        const intermediate = {type: "assistant", parent_tool_use_id: "agent", message: {content: [{type: "text", text: "Synthetic intermediate statement"}]}};
        const final = {type: "assistant", parent_tool_use_id: mode === "wrong parent" ? "other-agent" : "agent",
            message: {content: [{type: "text", text: text.slice(0, 12)}, {type: "text", text: text.slice(12)}]}};
        const completion = {...start, subtype: "task_notification", status: mode === "failed task" ? "failed" : "completed",
            task_id: mode === "wrong task" ? "other-task" : "task-agent", summary: mode === "shortened summary" ? text.slice(0, 12) : text};
        const sequence = [request, ...(mode === "missing start" ? [] : [start]), receipt, intermediate,
            ...(mode === "launch only" ? [] : [...(mode === "intermediate text" ? [] : [final]), completion])];
        const events = JSON.parse(JSON.stringify(sequence));
        const before = JSON.stringify(events);
        if (mode === "complete" || mode === "default background") {
            const handoff = JSON.parse(designStageHandoff({events, output: "Synthetic parent stop"}));
            expect(handoff.results).toEqual([{tool: "Agent", input, status: "success", output: text}]);
            const root = mkdtempSync(join(tmpdir(), "design-stage-background-"));
            const run = spyOn(sdkRunner, "runAgentSdkTest").mockResolvedValue({events,
                assistantTurns: events.filter((event: {type: string}) => event.type === "assistant"),
                toolCalls: [{tool: "Agent", input}], output: "Synthetic parent stop", exitReason: "success",
                turnsUsed: 1, durationMs: 0, costUsd: 0, model: "synthetic", claudeCodeVersion: "synthetic", resolvedBinaryPath: "synthetic"});
            try {
                const stage = await runDesignStage({root, skillPath: join(root, "SKILL.md"), logDir: root, env: {}},
                    "background", "Synthetic SDK boundary input", () => "Stop", true);
                expect(run).toHaveBeenCalledTimes(1);
                expect(stage.calls).toHaveLength(1);
                expect(stage.calls[0]).toMatchObject({tool: "Agent", toolUseId: "agent", input, resultStatus: "success", output: text});
                expect(stage.result.events).toBe(events);
            } finally {
                run.mockRestore();
                rmSync(root, {recursive: true, force: true});
            }
        } else {
            expect(() => designStageHandoff({events, output: "Synthetic parent stop"})).toThrow();
        }
        expect(JSON.stringify(events)).toBe(before);
    });


test("design operation checks ignore source lookups and prompt text but retain actual commands", () => {
    const calls = [
        {command: "rg 'parax-plan.ts publish-revision' /fixture/SKILL.md"},
        {command: "echo 'bun /fixture/bin/parax-design.ts system write'"},
        {command: "bun /fixture/bin/parax-design.ts imagegen --brief 'parax-plan.ts publish-revision; approval write' --output /fixture/image.png"},
        {command: "export ROOT=/fixture; bun \"$ROOT/bin/parax-plan.ts\" 'read-published' /fixture/plan.md"},
    ].map((input) => ({tool: "Bash", input, resultStatus: "success" as const, output: "Synthetic result, not an execution claim"}));
    expect(designCommands(calls)).toBe("parax-design.ts imagegen\nparax-plan.ts read-published");
    expect(designCommandArgs(calls[3]!, "/fixture/bin/parax-plan.ts", "read-published"))
        .toEqual([["read-published", "/fixture/plan.md"]]);
    expect(designCommandArgs(calls[3]!, "/other/bin/parax-plan.ts", "read-published")).toEqual([]);
    expect(designCommands([{...calls[3]!, subagentOf: "unrelated"}])).toBe("");
    expect(designCommands([{...calls[3]!, resultStatus: "error"}])).toBe("parax-plan.ts read-published");
});

test("protocol extraction preserves nested JSON and does not hide duplicate records", () => {
    const value = {status: "ok", nested: {text: "A brace } inside a string"}};
    const pretty = JSON.stringify(value, null, 2);
    expect(designJsonValues(`diagnostic\n${pretty}\nfinished`)).toEqual([value]);
    expect(designJsonValues(`${pretty}\n${JSON.stringify(value)}`)).toEqual([value, value]);
    expect(designJsonValues("No JSON result")).toEqual([]);
    expect(designJsonValues('{"status":"ok"')).toEqual([]);
});


test("protocol extraction uses complete values rather than nested fragments or diagnostic mentions", () => {
    const value = {status: "ok", image_path: '/fixture/a"}\\b.png', exit_code: 0, nested: [{text: "A brace } and [ inside a string"}]};
    const compact = JSON.stringify(value);
    const pretty = JSON.stringify(value, null, 2);
    for (const output of [compact, pretty, `  ${pretty}`, `${compact}SOURCE_BEFORE=abc\nSOURCE_AFTER=abc`, `diagnostic\n${pretty}finished`]) {
        expect(designJsonValues(output)).toEqual([value]);
    }
    for (const separator of ["", " ", "\n", "SOURCE_BEFORE=abc\n"]) {
        expect(designJsonValues(`${compact}${separator}${pretty}`)).toEqual([value, value]);
    }
    const outer = {status: "error", nested: value};
    expect(designJsonValues(JSON.stringify(outer))).toEqual([outer]);
    expect(designJsonValues(JSON.stringify([value]))).toEqual([[value]]);
    for (const output of [`diagnostic mentions ${compact}`, '{"status":"ok"', '{"nested":' + compact,
        '{"nested":' + compact + ', invalid}', '[{"status":"ok"}]}', '{"status":"ok"]', `${compact}\n{"truncated":`]) {
        expect(designJsonValues(output)).toEqual([]);
    }
});

test.each(["compact", "pretty", "joined diagnostic", "diagnostics around result", "duplicate", "adjacent duplicate", "truncated", "nested success", "array", "wrong status", "wrong path", "wrong exit", "failed tool", "unexecuted", "wrong output argument", "diagnostic mention"])(
    "Shotgun image lookup validates the complete receipt with %s", (mode) => {
        const source = ts.createSourceFile("shotgun.ts", readFileSync(join(import.meta.dir, "skill-e2e-design-shotgun.test.ts"), "utf8"), ts.ScriptTarget.Latest, true);
        const declarations = source.statements.filter((node): node is ts.FunctionDeclaration =>
            ts.isFunctionDeclaration(node) && node.name?.text === "imageGenerationIndex");
        expect(declarations).toHaveLength(1);
        const lookup = new Function("designCommandArgs", "designJsonValues",
            new Bun.Transpiler({loader: "ts"}).transformSync(declarations[0]!.getText(source)) + "\nreturn imageGenerationIndex;")(designCommandArgs, designJsonValues);
        const image = "/fixture/variant-A.png";
        const receipt = {status: mode === "wrong status" ? "error" : "ok",
            image_path: mode === "wrong path" ? "/fixture/variant-B.png" : image, exit_code: mode === "wrong exit" ? 7 : 0};
        const json = JSON.stringify(receipt, null, mode === "pretty" ? 2 : undefined);
        const output = mode === "joined diagnostic" ? `${json}SOURCE_BEFORE=abc\nSOURCE_AFTER=abc` :
            mode === "diagnostics around result" ? `diagnostic\n${json}done` :
            mode === "duplicate" ? `${json}\n${json}` : mode === "adjacent duplicate" ? json + json :
            mode === "truncated" ? json.slice(0, -1) : mode === "nested success" ? JSON.stringify({status: "error", receipt}) :
            mode === "array" ? `[${json}]` : mode === "diagnostic mention" ? `quoted result ${json}` : json;
        const command = `bun /fixture/bin/parax-design.ts imagegen --brief 'Synthetic input' --output ${mode === "wrong output argument" ? "/fixture/other.png" : image}`;
        const calls = mode === "unexecuted" ? [] : [{tool: "Bash", input: {command},
            resultStatus: mode === "failed tool" ? "error" : "success", output}];
        expect(lookup(calls, image)).toBe(["compact", "pretty", "joined diagnostic", "diagnostics around result"].includes(mode) ? 0 : -1);
    });

test.each(["inline", "file", "bun file", "node file", "cat file", "python file", "heredoc", "missing file", "unused file", "reassigned input", "modified input", "failed Codex", "unexecuted", "missing capture", "wrong receipt", "duplicate receipt", "missing result", "failed result", "wrong parent", "incomplete context"] as const)(
    "Consultation context assertions consume actual Codex input transport with %s", (mode) => {
        const root = mkdtempSync(join(tmpdir(), "design-input-"));
        try {
            const plan = join(root, "plan.md");
            const references = ["https://example.invalid/reference"];
            const context = `${plan}\nThe lab operator retains selected row context. Taste prefers restrained color. Existing DESIGN.md constrains typography. ${references[0]} returned 503 unavailable.`;
            const path = join(root, "task input.txt");
            const content = mode === "incomplete context" ? context.replace("Taste", "Preference") : context;
            if (mode !== "missing file") {
                writeFileSync(path, content);
            }
            // 替身只记录收到的参数，不调用模型或访问认证文件
            writeFileSync(join(root, "codex"), `#!${process.execPath}\n/**\n * @fileoverview 校准参数透传和退出码\n */\nconsole.log(JSON.stringify(process.argv.slice(2)));\nconsole.error("Synthetic diagnostic");\nprocess.exit(${mode === "failed Codex" ? 7 : 0});\n`, {mode: 0o755});
            const env = {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, "state"), TMPDIR: root,
                CODEX_HOME: root, CLAUDE_CONFIG_DIR: root, PATH: `${root}:${process.env.PATH}`};
            const capture = designCodexCapture({root, logDir: root}, "input", env);
            const readers: Record<string, string> = {
                "bun file": `bun -e 'process.stdout.write(await Bun.file(${JSON.stringify(path)}).text())'`,
                "node file": `bun -e 'process.stdout.write(require("fs").readFileSync(${JSON.stringify(path)}, "utf8"))'`,
                "cat file": `cat ${JSON.stringify(path)}`,
                "python file": `python3 -c 'from pathlib import Path; print(Path(${JSON.stringify(path)}).read_text(), end="")'`,
            };
            const assignment = mode === "inline" ? `DESIGN_CHECK_PROMPT='${content}'` : mode === "heredoc" ?
                `DESIGN_CHECK_PROMPT=$(cat <<'INPUT'\n${content}\nINPUT\n)` :
                `DESIGN_CHECK_PROMPT=$(${readers[mode] ?? `< ${JSON.stringify(path)}`})`;
            const command = `${assignment}\n${mode === "reassigned input" ? 'DESIGN_CHECK_PROMPT="Incomplete context"\n' : ""}` +
                `${mode === "unexecuted" ? "false && " : ""}codex exec ${mode === "unused file" ? '"Different input"' : mode === "modified input" ? '"${DESIGN_CHECK_PROMPT:0:3}"' : '"$DESIGN_CHECK_PROMPT"'} -s read-only`;
            const executed = Bun.spawnSync(["bash", "-c", command], {
                cwd: root, env: capture.env, stdout: "pipe", stderr: "pipe", stdin: "ignore",
            });
            expect(executed.exitCode).toBe(mode === "failed Codex" ? 7 : mode === "unexecuted" ? 1 : 0);
            const receipts = capture.read();
            expect(receipts).toHaveLength(mode === "unexecuted" ? 0 : 1);
            if (receipts.length) {
                expect(executed.stdout.toString().split("\n")[0]).toBe(JSON.stringify(receipts[0]!.args));
                expect(receipts[0]!.exitCode).toBe(executed.exitCode);
                expect(executed.stderr.toString()).toContain("Synthetic diagnostic");
            }
            const check: Parameters<typeof designCheckInput>[1] = {tool: "Bash", toolUseId: "codex", input: {command},
                resultStatus: mode === "failed result" || executed.exitCode !== 0 ? "error" : "success", output: executed.stdout.toString() + executed.stderr.toString()};
            const calls = [check];
            const events: sdkRunner.AgentSdkResult["events"] = JSON.parse(JSON.stringify(calls.flatMap((call) => [
                {type: "assistant", message: {content: [{type: "tool_use", id: call.toolUseId, name: call.tool, input: call.input}]}},
                {type: "user", message: {content: [{type: "tool_result", tool_use_id: mode === "wrong parent" ? "other" : call.toolUseId,
                    content: call.output, is_error: call.resultStatus === "error"}]}},
            ])));
            if (mode === "missing result") {
                events.pop();
            } else if (mode === "missing capture") {
                receipts.length = 0;
            } else if (mode === "wrong receipt") {
                receipts[0]!.id = "unrelated";
            } else if (mode === "duplicate receipt") {
                receipts.push(receipts[0]!);
            }
            const source = readFileSync(join(import.meta.dir, "skill-e2e-design-consultation.test.ts"), "utf8");
            const start = "                        const supplied = designCheckInput(advice, call);";
            const end = "\n                    }\n                    const starts = dispatched.map";
            expect(source.split(start)).toHaveLength(2);
            expect(source.split(end)).toHaveLength(2);
            const validate = new Function("expect", "designCheckInput", "advice", "call", "plan", "references",
                source.slice(source.indexOf(start), source.indexOf(end)));
            const stage = {calls, result: {events, codexReceipts: receipts}};
            if (["inline", "file", "bun file", "node file", "cat file", "python file", "heredoc"].includes(mode)) {
                validate(expect, designCheckInput, stage, check, plan, references);
                expect(JSON.parse(designCheckInput(stage, check)).args).toEqual(["exec", content, "-s", "read-only"]);
            } else {
                expect(() => validate(expect, designCheckInput, stage, check, plan, references)).toThrow();
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });



test.each(["Keep the selected row.\nKeep keyboard focus.", ""])("Consultation advice keeps the capture receipt out of stdout: %j", (answer) => {
    const root = mkdtempSync(join(tmpdir(), "design-advice-"));
    try {
        writeFileSync(join(root, "codex"), `#!${process.execPath}
if (process.argv[2] === "--version") {
    console.log("codex-cli 1.0.0");
} else {
    console.log(JSON.stringify({type:"item.completed", item:{type:"agent_message", text:process.env.FIXTURE_ADVICE}}));
    console.log(JSON.stringify({type:"turn.completed", usage:{input_tokens:1, output_tokens:1}}));
}
`, {mode: 0o755});
        const env = {PATH: `${root}:${process.env.PATH}`, HOME: root, CODEX_HOME: root, CODEX_API_KEY: "fixture", PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: root, FIXTURE_ADVICE: answer, DESIGN_CHECK_PROMPT: "Review this design"};
        const capture = designCodexCapture({root, logDir: root}, "dispatch", env);
        const entry = readFileSync(join(ROOT, "skills/design-consultation/SKILL.md"), "utf8");
        const command = [...entry.matchAll(/```bash\n([\s\S]*?)\n```/g)].find((block) => block[1]!.includes("CODEX_TIMEOUT_MS=300000"))![1]!;
        expect(Bun.spawnSync(["git", "init", "-q"], {cwd: root, env}).exitCode).toBe(0);
        const executed = Bun.spawnSync(["bash", "-c", command], {cwd: root, env: capture.env, stdout: "pipe", stderr: "pipe"});
        expect(executed.exitCode, executed.stderr.toString()).toBe(answer ? 0 : 1);
        expect(executed.stdout.toString()).toBe(answer ? "CODEX SAYS:\n> Keep the selected row.\n> Keep keyboard focus.\n" : "");
        const [receipt] = capture.read();
        expect(receipt!.input).toBe(env.DESIGN_CHECK_PROMPT);
        expect(executed.stderr.toString().split("\n")).toContain(`PARAX_TEST_CODEX_RECEIPT=${receipt!.id}`);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

test.each(["PDR", "Consultation"])("independent %s stage returns the actual Codex input receipt through the SDK environment", async (entry) => {
    const root = mkdtempSync(join(tmpdir(), "design-capture-stage-"));
    const env = {...process.env, HOME: root, TMPDIR: root, PARAX_STATE_ROOT: join(root, "state"),
        CLAUDE_CONFIG_DIR: root, CODEX_HOME: root, PATH: `${root}:${process.env.PATH}`};
    const prompt = `${root}/plan.md Settings: synthetic stage input.`;
    writeFileSync(join(root, "codex"), `#!${process.execPath}\n/**\n * @fileoverview 仅返回测试参数，不访问模型或认证\n */\nconsole.log(JSON.stringify(process.argv.slice(2)));\n`, {mode: 0o755});
    const run = spyOn(sdkRunner, "runAgentSdkTest").mockImplementation(async (options) => {
        const childEnv = hermeticChildEnv(root, options.env);
        expect(childEnv.HOME).toBe(root);
        expect(childEnv.CODEX_HOME).toBe(root);
        expect(childEnv.PATH?.split(":")[0]).toBe(join(root, "design-codex-capture", "wiring"));
        const command = `codex exec '${prompt}' -s read-only`;
        const executed = Bun.spawnSync(["bash", "-c", command], {cwd: root, env: childEnv, stdout: "pipe", stderr: "pipe"});
        expect(executed.exitCode, executed.stderr.toString()).toBe(0);
        const events = [
            {type: "assistant", message: {content: [{type: "tool_use", id: "check", name: "Bash", input: {command}}]}},
            {type: "user", message: {content: [{type: "tool_result", tool_use_id: "check", content: executed.stdout.toString() + executed.stderr.toString()}]}},
        ];
        return JSON.parse(JSON.stringify({events, exitReason: "success", output: "Synthetic stage result",
            assistantTurns: [{}], toolCalls: parseNDJSON(events.map((event) => JSON.stringify(event))).toolCalls}));
    });
    try {
        const fx = {root, logDir: root, skillPath: join(root, "SKILL.md"), env, planFile: join(root, "plan.md"), planTemp: join(root, "revision.md")};
        let stage;
        if (entry === "PDR") {
            const source = ts.createSourceFile("pdr.ts", readFileSync(join(import.meta.dir, "skill-e2e-plan-design-review.test.ts"), "utf8"), ts.ScriptTarget.Latest, true);
            const declaration = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "runLane");
            expect(declaration).toBeDefined();
            const deps = {expect, join, writeFileSync, designCodexCapture, runAgentSdkTest: sdkRunner.runAgentSdkTest,
                resolveClaudeBinary: () => undefined, evalsModel: () => "synthetic", artifactObservability: () => "Synthetic observability",
                credentialBoundaryViolations, parseNDJSON};
            const lane = new Function(...Object.keys(deps), new Bun.Transpiler({loader: "ts"}).transformSync(declaration!.getText(source)) + "\nreturn runLane;")(...Object.values(deps));
            stage = await lane(fx, "wiring", prompt, () => "Stop", true);
        } else {
            stage = await runDesignStage(fx, "wiring", prompt, () => "Stop", true);
        }
        expect(run).toHaveBeenCalledTimes(1);
        expect(run.mock.calls[0]![0]).toMatchObject({maxRetries: 0, timeoutMs: entry === "PDR" ? 540_000 : 300_000,
            responseIdleTimeoutMs: 90_000, maxTurns: entry === "PDR" ? 48 : 28, disallowedTools: []});
        expect(stage.result.codexReceipts).toHaveLength(1);
        expect(JSON.parse(designCheckInput(stage, stage.calls[0]!)).args).toEqual(["exec", prompt, "-s", "read-only"]);
    } finally {
        run.mockRestore();
        rmSync(root, {recursive: true, force: true});
    }
});

test.each(["inline", "file", "unread", "wrong parent", "unreferenced", "read error", "missing result", "incomplete context"] as const)(
    "Consultation context assertions require the supplied Agent input or its actual Read with %s", (mode) => {
        const plan = "/fixture/plan.md";
        const references = ["https://example.invalid/reference"];
        const context = `${plan}\nThe lab operator retains selected row context. Taste prefers restrained color. Existing DESIGN.md constrains typography. ${references[0]} returned 503 unavailable.`;
        const path = "/fixture/task.txt";
        const check = {tool: "Agent", toolUseId: "agent", input: {prompt: mode === "inline" ? context :
            mode === "unreferenced" ? "Read the supplied task" : `Read ${path} for the complete input`},
            resultStatus: "success", output: "Synthetic independent suggestion"};
        const events = [
            {type: "assistant", message: {content: [{type: "tool_use", id: "agent", name: "Agent", input: check.input}]}},
            ...(mode === "unread" ? [] : [
                {type: "assistant", parent_tool_use_id: mode === "wrong parent" ? "other" : "agent",
                    message: {content: [{type: "tool_use", id: "read", name: "Read", input: {file_path: path}}]}},
                ...(mode === "missing result" ? [] : [{type: "user", parent_tool_use_id: mode === "wrong parent" ? "other" : "agent",
                    message: {content: [{type: "tool_result", tool_use_id: "read", is_error: mode === "read error",
                        content: mode === "incomplete context" ? context.replace("Taste", "Preference") : context}]}}]),
            ]),
            {type: "user", message: {content: [{type: "tool_result", tool_use_id: "agent", content: check.output}]}},
        ];
        const source = readFileSync(join(import.meta.dir, "skill-e2e-design-consultation.test.ts"), "utf8");
        const start = "                        const supplied = designCheckInput(advice, call);";
        const end = "\n                    }\n                    const starts = dispatched.map";
        expect(source.split(start)).toHaveLength(2);
        expect(source.split(end)).toHaveLength(2);
        const validate = new Function("expect", "designCheckInput", "advice", "call", "plan", "references",
            source.slice(source.indexOf(start), source.indexOf(end)));
        if (mode === "inline" || mode === "file") {
            validate(expect, designCheckInput, {calls: [check], result: {events}}, check, plan, references);
        } else {
            expect(() => validate(expect, designCheckInput, {calls: [check], result: {events}}, check, plan, references)).toThrow();
        }
    });
