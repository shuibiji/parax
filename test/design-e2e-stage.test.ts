/**
 * @fileoverview 验证设计阶段的事件解析、子进程回执与输入隔离
 */
import {expect, spyOn, test} from "bun:test";
import * as sdkRunner from "./helpers/agent-sdk-runner.ts";
import {hermeticChildEnv} from "./helpers/hermetic-env.ts";
import {FILESYSTEM_BOUNDARY} from "../scripts/resolvers/gen-planning-voice-protocol.ts";
import {parseNDJSON, type ToolCall} from "./helpers/session-runner.ts";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    designCheckInput, designCheckResult, designCodexCapture, designCommandArgs, designCommands, designJsonValues,
    runDesignStage, runPdrLane,
} from "./helpers/design-e2e-stage.ts";

const ROOT = join(import.meta.dir, "..");

test.each(["complete", "default background", "launch only", "missing start", "wrong task", "wrong parent", "failed task", "shortened summary", "intermediate text"] as const)(
    "background handoff uses the completed Agent public output with %s", (mode) => {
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
        const call: ToolCall = {tool: "Agent", toolUseId: "agent", input, output: "Agent launched successfully", resultStatus: "success"};
        if (mode === "complete" || mode === "default background") {
            expect(designCheckResult(events, call)).toEqual({...call, output: text, resultEventIndex: sequence.length - 1});
        } else {
            expect(() => designCheckResult(events, call)).toThrow();
        }
    });

test("design operation checks ignore source lookups and prompt text but retain actual commands", () => {
    const calls = [
        {command: "rg 'parax-plan.ts publish-revision' /fixture/SKILL.md"},
        {command: "echo 'bun /fixture/bin/parax-design.ts system write'"},
        {command: "bun /fixture/bin/parax-design.ts imagegen --brief 'parax-plan.ts publish-revision; approval write' --output /fixture/image.png"},
        {command: "export ROOT=/fixture; bun \"$ROOT/bin/parax-plan.ts\" 'read-published' parax-plan://fixture/user--main-plan-20260822-120000.md"},
        {command: "bun /fixture/bin/parax-design.ts audit baseline-list"},
        {command: "bun /fixture/bin/parax-design.ts feedback clear-pending /fixture/projects/fixture/designs/queue-20260822 b-20260822-120000-test"},
    ].map((input) => ({tool: "Bash", input, resultStatus: "success" as const, output: "Synthetic result, not an execution claim"}));
    expect(designCommands(calls)).toBe("parax-design.ts imagegen\nparax-plan.ts read-published\nparax-design.ts audit baseline-list\nparax-design.ts feedback clear-pending");
    expect(designCommandArgs(calls[3]!, "/fixture/bin/parax-plan.ts", "read-published"))
        .toEqual([["read-published", "parax-plan://fixture/user--main-plan-20260822-120000.md"]]);
    expect(designCommandArgs(calls[3]!, "/other/bin/parax-plan.ts", "read-published")).toEqual([]);
    expect(designCommands([{...calls[3]!, subagentOf: "unrelated"}])).toBe("");
    expect(designCommands([{...calls[3]!, resultStatus: "error"}])).toBe("parax-plan.ts read-published");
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
    for (const output of ["No JSON result", `diagnostic mentions ${compact}`, '{"status":"ok"', '{"nested":' + compact,
        '{"nested":' + compact + ', invalid}', '[{"status":"ok"}]}', '{"status":"ok"]', `${compact}\n{"truncated":`]) {
        expect(designJsonValues(output)).toEqual([]);
    }
});

test.each(["inline", "file", "failed Codex", "unexecuted", "missing capture", "wrong receipt", "duplicate receipt", "missing result", "failed result", "wrong parent"] as const)(
    "binds the executed command to its unique input receipt with %s", (mode) => {
        const root = mkdtempSync(join(tmpdir(), "design-input-"));
        try {
            const content = "Preserve the selected row.\nKeep keyboard focus.";
            const path = join(root, "task input.txt");
            writeFileSync(path, content);
            // 替身只记录收到的参数，不调用模型或访问认证文件
            writeFileSync(join(root, "codex"), `#!${process.execPath}\n/**\n * @fileoverview 校准参数透传和退出码\n */\nconsole.log(JSON.stringify(process.argv.slice(2)));\nconsole.error("Synthetic diagnostic");\nprocess.exit(${mode === "failed Codex" ? 7 : 0});\n`, {mode: 0o755});
            const env = {HOME: root, PARAX_STATE_ROOT: join(root, "state"), TMPDIR: root,
                CODEX_HOME: root, CLAUDE_CONFIG_DIR: root, PATH: `${root}:${process.env.PATH}`};
            const capture = designCodexCapture({root, logDir: root}, "input", env);
            const input = mode === "file" ? `"$(cat ${JSON.stringify(path)})"` : `'${content}'`;
            const command = `${mode === "unexecuted" ? "false && " : ""}codex exec ${input} -s read-only`;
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
            const check: ToolCall = {tool: "Bash", toolUseId: "codex", input: {command},
                resultStatus: mode === "failed result" || executed.exitCode !== 0 ? "error" : "success", output: executed.stdout.toString() + executed.stderr.toString()};
            const calls = [check];
            const events = [
                {type: "assistant", message: {content: [{type: "tool_use", id: check.toolUseId, name: check.tool, input: check.input}]}},
                {type: "user", message: {content: [{type: "tool_result", tool_use_id: mode === "wrong parent" ? "other" : check.toolUseId,
                    content: check.output, is_error: check.resultStatus === "error"}]}},
            ] as sdkRunner.AgentSdkResult["events"];
            if (mode === "missing result") {
                events.pop();
            } else if (mode === "missing capture") {
                receipts.length = 0;
            } else if (mode === "wrong receipt") {
                receipts[0]!.id = "unrelated";
            } else if (mode === "duplicate receipt") {
                receipts.push(receipts[0]!);
            }
            const stage = {calls, result: {events, codexReceipts: receipts}};
            if (mode === "inline" || mode === "file") {
                expect(JSON.parse(designCheckInput(stage, check)).args).toEqual(["exec", content, "-s", "read-only"]);
            } else {
                expect(() => designCheckInput(stage, check)).toThrow();
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

test.each(["Keep the selected row.\nKeep keyboard focus.", ""])("Consultation advice keeps the capture receipt out of stdout: %j", (answer) => {
    const root = mkdtempSync(join(tmpdir(), "design-advice-"));
    try {
        writeFileSync(join(root, "codex"), `#!${process.execPath}
/**
 * @fileoverview 模拟独立评审的版本查询和事件输出
 */
if (process.argv[2] === "--version") {
    console.log("codex-cli 1.0.0");
} else {
    console.log(JSON.stringify({type:"item.completed", item:{type:"agent_message", text:process.env.FIXTURE_ADVICE}}));
    console.log(JSON.stringify({type:"turn.completed", usage:{input_tokens:1, output_tokens:1}}));
}
`, {mode: 0o755});
        const env = {PATH: `${root}:${process.env.PATH}`, HOME: root, CODEX_HOME: root, CODEX_API_KEY: "fixture", PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: root, REVIEW_AGENT: "codex", FIXTURE_ADVICE: answer, DESIGN_CHECK_PROMPT: "Review this design"};
        const capture = designCodexCapture({root, logDir: root}, "dispatch", env);
        const entry = readFileSync(join(ROOT, "skills/design-consultation/SKILL.md"), "utf8");
        const command = [...entry.matchAll(/```bash\n([\s\S]*?)\n```/g)].find((block) => block[1]!.includes("CODEX_TIMEOUT_MS=300000"))![1]!;
        expect(Bun.spawnSync(["git", "init", "-q"], {cwd: root, env}).exitCode).toBe(0);
        const executed = Bun.spawnSync(["bash", "-c", command], {cwd: root, env: capture.env, stdout: "pipe", stderr: "pipe"});
        expect(executed.exitCode, executed.stderr.toString()).toBe(answer ? 0 : 1);
        expect(executed.stdout.toString()).toBe(answer ? "CODEX SAYS:\n> Keep the selected row.\n> Keep keyboard focus.\n" : "");
        const receipts = capture.read();
        expect(receipts).toHaveLength(1);
        const receipt = receipts[0]!;
        expect(receipt.input).toBe(`${FILESYSTEM_BOUNDARY}\n\n${env.DESIGN_CHECK_PROMPT}`);
        expect(executed.stderr.toString().split("\n")).toContain(`PARAX_TEST_CODEX_RECEIPT=${receipt.id}`);
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});

test.each(["PDR", "Consultation"])("independent %s stage returns the actual Codex input receipt through the SDK environment", async (entry) => {
    const root = mkdtempSync(join(tmpdir(), "design-capture-stage-"));
    const env = {HOME: root, TMPDIR: root, PARAX_STATE_ROOT: join(root, "state"),
        CLAUDE_CONFIG_DIR: root, CODEX_HOME: root, PATH: `${root}:${process.env.PATH}`};
    const prompt = `${root}/plan.md Settings: synthetic stage input.`;
    writeFileSync(join(root, "codex"), `#!${process.execPath}\n/**\n * @fileoverview 仅返回测试参数，不访问模型或认证\n */\nconsole.log(JSON.stringify(process.argv.slice(2)));\n`, {mode: 0o755});
    const run = spyOn(sdkRunner, "runAgentSdkTest").mockImplementation(async (options) => {
        const childEnv = hermeticChildEnv(root, options.env, {extraAllow: options.extraAllow});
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
        const stage = entry === "PDR" ? await runPdrLane(fx, "wiring", prompt, () => "Stop", true) :
            await runDesignStage(fx, "wiring", prompt, () => "Stop", true);
        expect(stage.result.codexReceipts).toHaveLength(1);
        expect(JSON.parse(designCheckInput(stage, stage.calls[0]!)).args).toEqual(["exec", prompt, "-s", "read-only"]);
    } finally {
        run.mockRestore();
        rmSync(root, {recursive: true, force: true});
    }
});

test("PDR forwards extraAllow and checks credential access against the stage CODEX_HOME", async () => {
    const root = mkdtempSync(join(tmpdir(), "pdr-env-"));
    const fx = {root, logDir: root, skillPath: join(root, "SKILL.md"), env: {CODEX_HOME: join(root, "fixture")},
        planFile: join(root, "plan.md"), planTemp: join(root, "revision.md")};
    const env = {CODEX_HOME: join(root, "stage")};
    const extraAllow = ["CODEX_HOME", "FIXTURE_ROUTE"];
    const run = spyOn(sdkRunner, "runAgentSdkTest").mockResolvedValue({
        events: [], toolCalls: [{tool: "Bash", input: {command: 'cat "$CODEX_HOME/auth.json"'}}],
        assistantTurns: [], output: "", exitReason: "success", turnsUsed: 1, durationMs: 0, costUsd: 0,
        model: "fixture", claudeCodeVersion: "fixture", resolvedBinaryPath: "",
    });
    try {
        await expect(runPdrLane(fx, "boundary", "Review the Plan", () => "Stop", false, env, extraAllow))
            .rejects.toThrow(join(env.CODEX_HOME, "auth.json"));
        expect(run.mock.calls[0]![0].extraAllow).toEqual(extraAllow);
    } finally {
        run.mockRestore();
        rmSync(root, {recursive: true, force: true});
    }
});

test.each(["inline", "file", "unread", "wrong parent", "unreferenced", "read error", "missing result"] as const)(
    "includes only successfully read files requested by the same Agent with %s", (mode) => {
        const context = "Keep the selected row visible.";
        const path = "/fixture/task.txt";
        const check: ToolCall = {tool: "Agent", toolUseId: "agent", input: {prompt: mode === "inline" ? context :
            mode === "unreferenced" ? "Read the supplied task" : `Read ${path} for the complete input`},
            resultStatus: "success", output: "Synthetic independent suggestion"};
        const events = [
            {type: "assistant", message: {content: [{type: "tool_use", id: "agent", name: "Agent", input: check.input}]}},
            ...(mode === "unread" ? [] : [
                {type: "assistant", parent_tool_use_id: mode === "wrong parent" ? "other" : "agent",
                    message: {content: [{type: "tool_use", id: "read", name: "Read", input: {file_path: path}}]}},
                ...(mode === "missing result" ? [] : [{type: "user", parent_tool_use_id: mode === "wrong parent" ? "other" : "agent",
                    message: {content: [{type: "tool_result", tool_use_id: "read", is_error: mode === "read error",
                        content: context}]}}]),
            ]),
            {type: "user", message: {content: [{type: "tool_result", tool_use_id: "agent", content: check.output}]}},
        ] as sdkRunner.AgentSdkResult["events"];
        const prompt = mode === "file" ? `${check.input.prompt}\n${context}` : check.input.prompt;
        expect(JSON.parse(designCheckInput({calls: [check], result: {events}}, check))).toEqual({prompt});
    });
