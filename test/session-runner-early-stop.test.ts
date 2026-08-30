/**
 * @fileoverview 验证 Skill 会话运行器的提前终止行为
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {runSkill} from "./helpers/session-runner.ts";

/**
 * 创建按间隔输出流式事件的假 Claude 可执行文件
 */
function fakeClaudeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-fake-claude-"));
    const line = (text: string): string =>
        JSON.stringify({type: "assistant", message: {content: [{type: "text", text}]}});
    const script = [
        "#!/bin/sh",
        "cat >/dev/null",  // 提示词从 stdin 进来，读掉免得写端拿到 EPIPE
        `echo '${line("**Phase 1 complete.** first")}'`,
        "sleep 0.2",
        `echo '${line("**Phase 2 complete.** second")}'`,
        "sleep 0.2",
        `echo '${line("**Phase 3 complete.** third")}'`,
        // 真流程这里还要跑很久；提前收工就是不等这一段。
        // `exec` 是必须的：非交互 sh 在跑前台命令时要等它结束才处理 SIGTERM，
        // 不 exec 的话杀进程要等满 30 秒 —— 那量到的是夹具的毛病，不是被测机制。
        // exec 之后 sleep 顶替 sh，收到信号立刻死，跟真 claude 的行为一致。
        "exec sleep 30",
        "",
    ].join("\n");
    const path = join(dir, "claude");
    writeFileSync(path, script);
    chmodSync(path, 0o755);
    return dir;
}

function fakeTimeoutResultClaudeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-fake-timeout-claude-"));
    const result = JSON.stringify({
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        result: "Interrupted by termination signal",
    });
    const script = [
        "#!/usr/bin/env bun",
        "await Bun.stdin.text();",
        // 先把错误 result 送进转录，再挂住直到硬超时。这样不依赖 SIGTERM 后的
        // stdout（运行器会主动取消读端），仍能验证 timeout 必须压过 result subtype。
        `console.log(${JSON.stringify(result)});`,
        "setInterval(() => {}, 1000);",
        "",
    ].join("\n");
    const path = join(dir, "claude");
    writeFileSync(path, script);
    chmodSync(path, 0o755);
    return dir;
}

function fakeToolResultClaudeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-fake-tool-result-claude-"));
    const toolUse = JSON.stringify({
        type: "assistant",
        message: {content: [{type: "tool_use", id: "tool-1", name: "Read", input: {file_path: "/fixture"}}]},
    });
    const toolResult = JSON.stringify({
        type: "user",
        message: {content: [{type: "tool_result", tool_use_id: "tool-1", content: "ok"}]},
    });
    const script = [
        "#!/bin/sh",
        "cat >/dev/null",
        `echo '${toolUse}'`,
        "sleep 0.2",
        `echo '${toolResult}'`,
        "exec sleep 30",
        "",
    ].join("\n");
    const path = join(dir, "claude");
    writeFileSync(path, script);
    chmodSync(path, 0o755);
    return dir;
}

function fakeSameChunkClaudeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-fake-same-chunk-claude-"));
    const trigger = JSON.stringify({
        type: "assistant",
        parent_tool_use_id: null,
        message: {model: "fixture-response-model", content: [{type: "text", text: "SAME_CHUNK_TRIGGER"}]},
    });
    const result = JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: false,
        result: "COMPLETE_METADATA",
        total_cost_usd: 0.125,
        num_turns: 3,
    });
    const script = [
        "#!/bin/sh",
        "cat >/dev/null",
        `printf '%s\\n%s\\n' '${trigger}' '${result}'`,
        "exec sleep 30",
        "",
    ].join("\n");
    const path = join(dir, "claude");
    writeFileSync(path, script);
    chmodSync(path, 0o755);
    return dir;
}

async function runFake(
    bin: string,
    timeout: number,
    stopWhen?: Parameters<typeof runSkill>[0]["stopWhen"],
): ReturnType<typeof runSkill> {
    const cwd = mkdtempSync(join(tmpdir(), "parax-fake-run-cwd-"));
    try {
        return await runSkill({
            prompt: "irrelevant — the fake binary ignores it",
            workingDirectory: cwd,
            runtimeRoot: cwd,
            model: "fake-model",
            timeout,
            ...(stopWhen === undefined ? {} : {stopWhen}),
            env: {PATH: `${bin}:${process.env["PATH"] ?? ""}`},
        });
    } finally {
        rmSync(bin, {recursive: true, force: true});
        rmSync(cwd, {recursive: true, force: true});
    }
}

async function runTimeoutResult(): ReturnType<typeof runSkill> {
    const bin = fakeTimeoutResultClaudeDir();
    const cwd = mkdtempSync(join(tmpdir(), "parax-timeout-result-cwd-"));
    try {
        return await runSkill({
            prompt: "irrelevant — the fake binary ignores it",
            workingDirectory: cwd,
            runtimeRoot: cwd,
            model: "fake-model",
            timeout: 500,
            env: {PATH: `${bin}:${process.env["PATH"] ?? ""}`},
        });
    } finally {
        rmSync(bin, {recursive: true, force: true});
        rmSync(cwd, {recursive: true, force: true});
    }
}

async function run(stopWhen?: (visible: string) => boolean): ReturnType<typeof runSkill> {
    const bin = fakeClaudeDir();
    const cwd = mkdtempSync(join(tmpdir(), "parax-early-stop-cwd-"));
    try {
        return await runSkill({
            prompt: "irrelevant — the fake binary ignores it",
            workingDirectory: cwd,
            runtimeRoot: cwd,
            model: "fake-model",
            timeout: 20_000,
            ...(stopWhen === undefined ? {} : {stopWhen}),
            env: {PATH: `${bin}:${process.env["PATH"] ?? ""}`},
        });
    } finally {
        rmSync(bin, {recursive: true, force: true});
        rmSync(cwd, {recursive: true, force: true});
    }
}

describe("runSkill stops after collecting the requested evidence", () => {
    test("a terminal marker stops execution without waiting for the final delay", async () => {
        const started = Date.now();
        const result = await run((visible) => visible.includes("**Phase 3 complete.**"));
        const elapsed = Date.now() - started;

        expect(result.exitReason, "early completion remains distinct from timeout")
            .toBe("stopped_early");
        expect(result.usageReported, "missing result data does not masquerade as zero usage").toBe(false);
        expect(elapsed, `等满了假进程那 30 秒（${elapsed}ms），提前收工没生效`)
            .toBeLessThan(15_000);
        // 三行标记都收到了：收工发生在证据到手之后，不是之前。
        expect(result.output === "" || typeof result.output === "string").toBe(true);
        const texts = result.transcript.flatMap((event) => {
            const message = event["message"] as {content?: unknown[]} | undefined;
            return (message?.content ?? []).flatMap((item) => {
                const block = item as {type?: string; text?: string};
                return block.type === "text" && block.text ? [block.text] : [];
            });
        });
        expect(texts, "early completion discarded transcript lines already received").toEqual([
            "**Phase 1 complete.** first",
            "**Phase 2 complete.** second",
            "**Phase 3 complete.** third",
        ]);
    }, 60_000);

    test("an unmet predicate follows the timeout path", async () => {
        const result = await run((visible) => visible.includes("this text never appears"));
        expect(result.exitReason, "execution reported early completion without matching the predicate").toBe("timeout");
    }, 60_000);

    test("tool evidence waits for the matching successful tool result", async () => {
        const result = await runFake(
            fakeToolResultClaudeDir(),
            2_000,
            (_visible, calls) => calls.some((call) =>
                call.toolUseId === "tool-1" && call.resultStatus === "success"
            ),
        );
        expect(result.exitReason, "the live predicate saw tool use without incorporating its tool result")
            .toBe("stopped_early");
        expect(result.toolCalls).toContainEqual({
            tool: "Read",
            input: {file_path: "/fixture"},
            resultStatus: "success",
            output: "ok",
            toolUseId: "tool-1",
        });
    }, 10_000);

    test("early completion preserves complete lines from the triggering stdout chunk", async () => {
        const result = await runFake(
            fakeSameChunkClaudeDir(),
            5_000,
            (visible) => visible.includes("SAME_CHUNK_TRIGGER"),
        );
        expect(result.exitReason).toBe("stopped_early");
        expect(result.transcript.some((event) => event["type"] === "result"),
            "a complete result line after the marker was dropped from the same chunk").toBe(true);
        expect(result.output).toBe("COMPLETE_METADATA");
        expect(result.costUsd).toBe(0.125);
        expect(result.turnsUsed).toBe(3);
        expect(result.usageReported).toBe(true);
        expect(result.model).toBe("fixture-response-model");
    }, 10_000);

    test("an error result received before the limit does not override timeout attribution", async () => {
        const result = await runTimeoutResult();
        expect(result.transcript.some((event) =>
            event["type"] === "result" && event["subtype"] === "error_during_execution"
        ), "the synthetic execution error never entered the transcript").toBe(true);
        expect(result.exitReason, "the hard limit was misreported as an ordinary execution error")
            .toBe("timeout");
        expect(result.model, "the requested model masqueraded as an actual model without an assistant response")
            .toBe("unknown");
    }, 10_000);

    test("calls without a predicate retain their existing behavior", async () => {
        const result = await run();
        expect(result.exitReason).toBe("timeout");
    }, 60_000);
});
