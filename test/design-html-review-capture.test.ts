/**
 * @fileoverview 验证设计短场景识别真实命令且保持夹具文件边界
 */
import {expect, spyOn, test} from "bun:test";
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import * as sdk from "./helpers/agent-sdk-runner.ts";

import {captureDesignCli, cli, expectSimplePretextExecution, fixture, template} from "./helpers/design-html-e2e-fixture.ts";
import {inlinePretextHtml} from "../lib/pretext-artifact.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";

import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {runDesignCapture, successfulDesignCommands} from "./helpers/design-html-review-capture.ts";
import type {SkillRunResult} from "./helpers/session-runner.ts";

/**
 * 构造命令解析器的合成输入而不执行业务
 * @param command Shell 命令
 */
function bash(command: string): SkillRunResult["toolCalls"][number] {
    return {tool: "Bash", input: {command}, output: "", resultStatus: "success"};
}

test("matches exact reader operands through quoted shell variables", () => {
    const calls = [bash('bun "$PARAX_ROOT/bin/parax-plan.ts" read-published "$PARAX_ROOT/plan.md"'),
        bash('PARAX_ROOT=/fixture; bun "$PARAX_ROOT/bin/parax-design.ts" approval read "$PARAX_ROOT/designs/checkout-20260925"')];
    expect(successfulDesignCommands(calls, "/fixture").split("\n")).toEqual([
        "parax-plan.ts read-published /fixture/plan.md",
        "parax-design.ts approval read /fixture/designs/checkout-20260925",
    ]);
});

test("does not count printed command text, failed calls or child calls as successful parent execution", () => {
    const command = "bun /fixture/bin/parax-design.ts finalized write /fixture/designs/checkout-20260925 input.json staged.html";
    const calls = [bash(`printf '%s' '${command}'`),
        {...bash(command), resultStatus: "error" as const},
        {...bash(command), subagentOf: "child-call"}];
    expect(successfulDesignCommands(calls, "/fixture")).toBe("");
});

test("keeps SDK output inside the fixture without allowing outside credential files", () => {
    const root = "/fixture";
    const read = {tool: "Read", input: {file_path: `${root}/tmp/.claude/projects/session/tool-results/output.txt`}};
    expect(credentialBoundaryViolations({toolCalls: [read]}, root)).toEqual([]);
    for (const path of ["/operator/.claude/credentials.json", "/operator/.codex/auth.json", "/fixture/../outside.txt"]) {
        expect(credentialBoundaryViolations({toolCalls: [{...read, input: {file_path: path}}]}, root)).toEqual([path]);
    }
});

test("records direct, redirected and Python-spawned reader argv without changing production stdout", () => {
    const fx = fixture("reader-observation");
    try {
        const designDir = cli(fx, "finalized", "prepare", "queue").designDir as string;
        const source = join(fx.root, "tmp", "template.html");
        const staged = join(fx.root, "tmp", "candidate.html");
        const input = join(fx.root, "tmp", "input.json");
        writeFileSync(source, template());
        const inline = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design-html.ts"), "inline", source, staged], {cwd: fx.root});
        expect(inline.exitCode).toBe(0);
        writeFileSync(input, JSON.stringify({source_mockup: null, source_plan: null, mode: "freeform",
            pretext_tier: "Simple layout", framework: "vanilla", iterations: 0, screen: "queue"}));
        cli(fx, "finalized", "write", designDir, input, staged);
        const capture = captureDesignCli(fx);
        const env = {...process.env, HOME: fx.root, TMPDIR: join(fx.root, "tmp"), SLUG: "fixture",
            PARAX_STATE_ROOT: join(fx.root, ".parax"), ...capture.env};
        const command = [process.execPath, join(fx.root, "bin/parax-design.ts"), "finalized", "read", designDir];
        const direct = Bun.spawnSync(command, {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
        const nested = Bun.spawnSync(["python3", "-c", `import subprocess; print(subprocess.check_output(${JSON.stringify(command)}, text=True), end='')`],
            {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
        expect(direct.exitCode, direct.stderr.toString()).toBe(0);
        expect(nested.exitCode, nested.stderr.toString()).toBe(0);
        expect(nested.stdout.toString()).toBe(direct.stdout.toString());
        const plain = Bun.spawnSync(command, {cwd: fx.root, env: {...env, BUN_OPTIONS: ""}, stdout: "pipe", stderr: "pipe"});
        expect(plain.exitCode, plain.stderr.toString()).toBe(0);
        expect(direct.stdout.toString()).toBe(plain.stdout.toString());
        expect(JSON.parse(direct.stdout.toString()).designDir).toBe(designDir);
        const redirectedPath = join(fx.root, "tmp", "readback.json");
        const redirected = Bun.spawnSync(["bash", "-c", `export PARAX_ROOT=${JSON.stringify(fx.root)} DESIGN_DIR=${JSON.stringify(designDir)}
${JSON.stringify(process.execPath)} "$PARAX_ROOT/bin/parax-design.ts" finalized read "$DESIGN_DIR" > ${JSON.stringify(redirectedPath)}`],
            {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
        expect(redirected.exitCode, redirected.stderr.toString()).toBe(0);
        expect(redirected.stdout.toString()).toBe("");
        expect(readFileSync(redirectedPath, "utf8")).toBe(direct.stdout.toString());
        const printed = Bun.spawnSync(["printf", "%s", command.join(" ")], {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
        expect(printed.exitCode).toBe(0);
        expect(capture.read()).toEqual([
            {args: ["finalized", "read", designDir], exitCode: 0},
            {args: ["finalized", "read", designDir], exitCode: 0},
            {args: ["finalized", "read", designDir], exitCode: 0},
        ]);
        expect(capture.outputs()).toEqual(Array.from({length: 3}, () => ({
            args: ["finalized", "read", designDir], stdout: direct.stdout.toString(),
        })));
        const invalid = Bun.spawnSync([...command.slice(0, -1), designDir + "-missing"], {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
        expect(invalid.exitCode).not.toBe(0);
        expect(capture.read().at(-1)?.exitCode).toBe(invalid.exitCode);
        expect(capture.outputs()).toHaveLength(3);
        const suppressed = Bun.spawnSync(["bash", "-c",
            [...command.slice(0, -1), designDir + "-missing"].map((arg) => JSON.stringify(arg)).join(" ") + " || true"],
            {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
        expect(suppressed.exitCode, suppressed.stderr.toString()).toBe(0);
        expect(capture.read().at(-1)).toEqual({args: ["finalized", "read", designDir + "-missing"], exitCode: invalid.exitCode});
        expect(capture.outputs()).toHaveLength(3);
        expect(capture.commands()).not.toContain(designDir + "-missing");
    } finally {
        fx.cleanup();
    }
});

test("records actual Plan and browser execution even when the parent shell fails", () => {
    const fx = fixture("cli-observation");
    const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp, SLUG: "fixture"};
    try {
        const marker = "Keep the checkout retry action visible";
        const planPath = publishCasePlan(fx.root, fx.root, env, marker, "Retry is available after checkout fails.");
        const capture = captureDesignCli(fx);
        const page = join(fx.root, "tmp", "queue.html");
        writeFileSync(page, "<main><button>Checkout queue</button></main>");
        const load = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "load-html", page],
            {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
        expect(load.exitCode, load.stderr.toString()).toBe(0);
        const relativePlan = planPath.slice(fx.root.length + 1);
        const executed = Bun.spawnSync(["bash", "-c", `
if [ -f "$PWD/${relativePlan}" ]; then
    ${JSON.stringify(process.execPath)} "$PWD/bin/parax-plan.ts" read-published "$PWD/${relativePlan}"
fi
${JSON.stringify(process.execPath)} "$PWD/bin/parax-browser.ts" snapshot
printf '%s\\n' 'bun bin/parax-plan.ts read-published /not-executed.md'
if false; then
    ${JSON.stringify(process.execPath)} "$PWD/bin/parax-plan.ts" read-published /not-executed.md
fi
exit 7`], {cwd: fx.root, env: {...env, ...capture.env}, stdout: "pipe", stderr: "pipe"});
        expect(executed.exitCode, executed.stderr.toString()).toBe(7);
        expect(executed.stdout.toString()).toContain(marker);
        expect(executed.stdout.toString()).toContain("Checkout queue");
        expect(capture.read("parax-plan.ts")).toEqual([{args: ["read-published", planPath], exitCode: 0}]);
        expect(capture.read("parax-browser.ts")).toEqual([{args: ["snapshot"], exitCode: 0}]);
        expect(capture.read()).toEqual([]);
        expect(capture.commands().split("\n")).toEqual([
            `parax-plan.ts read-published ${planPath}`, "parax-browser.ts snapshot",
        ]);
        const args = ["js", "(() => { document.body.textContent = 'Queue ready'; return document.body.textContent; })()"];
        const command = [process.execPath, join(fx.root, "bin/parax-browser.ts"), ...args];
        const nested = Bun.spawnSync(["python3", "-c", `import subprocess; print(subprocess.check_output(${JSON.stringify(command)}, text=True), end='')`],
            {cwd: fx.root, env: {...env, ...capture.env}, stdout: "pipe", stderr: "pipe"});
        expect(nested.exitCode, nested.stderr.toString()).toBe(0);
        const plain = Bun.spawnSync(command, {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
        expect(plain.exitCode, plain.stderr.toString()).toBe(0);
        expect(nested.stdout.toString()).toBe(plain.stdout.toString());
        const response = capture.outputs("parax-browser.ts").find((record) => record.args[0] === "js");
        expect(response).toEqual({args, stdout: nested.stdout.toString()});
        expect(JSON.parse(response!.stdout)).toMatchObject({ok: true, command: "js", result: {value: expect.stringContaining("Queue ready")}});
    } finally {
        Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
            {cwd: fx.root, env, stdout: "ignore", stderr: "ignore"});
        fx.cleanup();
    }
}, 30_000);

for (const denied of [true, false]) {
    test(denied ? "retains a native denied call without treating it as executed" : "does not hide an executed call merely because it prints a denial message", async () => {
        const root = mkdtempSync(join(tmpdir(), "design-permission-"));
        const logDir = join(root, "logs");
        mkdirSync(logDir);
        mkdirSync(join(root, "tmp"));
        const input = {command: "cat /outside/fixture.txt"};
        const execute = spyOn(sdk, "runAgentSdkTest").mockImplementation(async (options) => {
            if (denied) {
                const permission = await options.canUseTool!("Bash", input, {
                    signal: new AbortController().signal, toolUseID: "blocked-call", requestId: "unit-request",
                });
                expect(permission?.behavior).toBe("deny");
            }
            return {
                events: [
                    {type: "assistant", message: {model: "unit-fixture", content: [{type: "tool_use", id: "blocked-call", name: "Bash", input}]}},
                    {type: "user", message: {content: [{type: "tool_result", tool_use_id: "blocked-call", is_error: true, content: "Only authorized fixture-local operations are allowed"}]}},
                ] as sdk.AgentSdkResult["events"],
                assistantTurns: [], toolCalls: [], output: "Synthetic permission control", exitReason: "success",
                turnsUsed: 1, durationMs: 0, costUsd: 0, model: "unit-fixture",
                claudeCodeVersion: "unit-fixture", resolvedBinaryPath: "unit-fixture",
            };
        });
        try {
            const run = runDesignCapture({prompt: "Synthetic permission control", workingDirectory: root, runtimeRoot: root,
                allowedTools: ["Bash"], logDir, testName: "permission-control", env: {HOME: root, TMPDIR: join(root, "tmp")}});
            if (denied) {
                const result = await run;
                expect(result.toolCalls).toHaveLength(1);
                expect(result.toolCalls[0]?.resultStatus).toBe("error");
                expect(JSON.parse(readFileSync(join(logDir, "permission-control-permission-denials.json"), "utf8"))).toEqual(["blocked-call"]);
            } else {
                await expect(run).rejects.toThrow();
            }
        } finally {
            execute.mockRestore();
            rmSync(root, {recursive: true, force: true});
        }
    });
}

test("passes fixture answers and isolated paths through the SDK", async () => {
    const fx = fixture("answer-control");
    const {root, logDir} = fx;
    const env = {HOME: root, TMPDIR: join(root, "tmp"), PARAX_STATE_ROOT: join(root, ".parax")};
    const input = {questions: [{question: "Save this complete document?", header: "Save", multiSelect: false,
        options: [{label: "Save", description: "Write the displayed document"}, {label: "Skip", description: "Leave the file unchanged"}]}]};
    const execute = spyOn(sdk, "runAgentSdkTest").mockImplementation(async (options) => {
        const ignored = Bun.spawnSync(["git", "check-ignore", "--", options.env!.CLAUDE_CONFIG_DIR!],
            {cwd: root, stdout: "pipe", stderr: "pipe"});
        expect(ignored.exitCode, ignored.stderr.toString()).toBe(0);
        expect(options.env).toMatchObject({...env, CLAUDE_CONFIG_DIR: join(root, "tmp", ".claude")});
        expect(options.permissionMode).toBe("default");
        expect(options.strictMcpConfig).toBe(true);
        const permission = await options.canUseTool!("AskUserQuestion", input, {
            signal: new AbortController().signal, toolUseID: "document-question", requestId: "unit-question",
        });
        expect(permission).toMatchObject({behavior: "allow", updatedInput: {
            answers: {"Save this complete document?": "Save"},
        }});
        return {
            events: [
                {type: "assistant", message: {model: "unit-fixture", content: [{type: "tool_use", id: "document-question", name: "AskUserQuestion", input}]}},
                {type: "user", message: {content: [{type: "tool_result", tool_use_id: "document-question", content: "Synthetic fixture answer"}]}},
            ] as sdk.AgentSdkResult["events"],
            assistantTurns: [], toolCalls: [], output: "Synthetic answer control", exitReason: "success",
            turnsUsed: 1, durationMs: 0, costUsd: 0, model: "unit-fixture",
            claudeCodeVersion: "unit-fixture", resolvedBinaryPath: "unit-fixture",
        };
    });
    try {
        const result = await runDesignCapture({prompt: "Synthetic answer control", workingDirectory: root, runtimeRoot: root,
            allowedTools: ["AskUserQuestion"], logDir, testName: "answer-control", env, answer: () => "Save"});
        expect(result.exitReason).toBe("success");
    } finally {
        execute.mockRestore();
        fx.cleanup();
    }
});

test("observes direct and destructured Pretext execution but rejects comments and uncalled code", async () => {
    const bundle = readFileSync(join(import.meta.dir, "../assets/pretext/pretext.js"), "utf8");
    for (const script of [
        "const p=Pretext.prepare('Queue ready','16px Arial'); Pretext.layout(p,300,24);",
        "const {prepare,layout}=Pretext; const p=prepare('Queue ready','16px Arial'); layout(p,300,24);",
    ]) {
        await expectSimplePretextExecution(inlinePretextHtml(
            `<!doctype html><main>Queue</main><!-- PARAX_PRETEXT_BUNDLE --><script>${script}</script>`, bundle));
    }
    for (const script of [
        "// Pretext.prepare('Queue ready'); Pretext.layout();",
        "function unused(){const p=Pretext.prepare('Queue ready','16px Arial');Pretext.layout(p,300,24);}",
    ]) {
        await expect(expectSimplePretextExecution(inlinePretextHtml(
            `<!doctype html><main>Queue</main><!-- PARAX_PRETEXT_BUNDLE --><script>${script}</script>`, bundle)))
            .rejects.toThrow("waitForFunction: Timeout");
    }
}, 30_000);
