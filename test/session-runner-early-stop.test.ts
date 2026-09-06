/**
 * @fileoverview 用免费假进程验证代理运行器的提前终止与超时归因
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {runSkill} from "./helpers/session-runner.ts";
import {planReviewRunnerPollingCommands} from "./helpers/transcript-analysis.ts";

/**
 * 创建按阶段输出事件后保持运行的假 Claude 命令
 * @returns 包含假命令的临时目录
 */
function fakeClaudeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-fake-claude-"));
    /**
     * 编码一条 assistant 事件
     * @param text 事件文本
     * @returns NDJSON 行
     */
    const line = (text: string): string =>
        JSON.stringify({type: "assistant", message: {content: [{type: "text", text}]}});
    const script = [
        "#!/bin/sh",
        "cat >/dev/null",
        `echo '${line("**Phase 1 complete.** first")}'`,
        "sleep 0.2",
        `echo '${line("**Phase 2 complete.** second")}'`,
        "sleep 0.2",
        `echo '${line("**Phase 3 complete.** third")}'`,
        "exec sleep 30",
        "",
    ].join("\n");
    const path = join(dir, "claude");
    writeFileSync(path, script);
    chmodSync(path, 0o755);
    return dir;
}

/**
 * 创建先输出错误结果再保持运行的假 Claude 命令
 * @returns 包含假命令的临时目录
 */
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
        `console.log(${JSON.stringify(result)});`,
        "setInterval(() => {}, 1000);",
        "",
    ].join("\n");
    const path = join(dir, "claude");
    writeFileSync(path, script);
    chmodSync(path, 0o755);
    return dir;
}

/**
 * 创建依次输出工具调用与工具结果的假 Claude 命令
 * @returns 包含假命令的临时目录
 */
function fakeToolResultClaudeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-fake-tool-result-claude-"));
    const toolUse = JSON.stringify({
        type: "assistant",
        message: {
            content: [
                {type: "tool_use", id: "tool-1", name: "Read", input: {file_path: "/fixture"}},
            ],
        },
    });
    const toolResult = JSON.stringify({
        type: "user",
        message: {
            content: [
                {type: "tool_result", tool_use_id: "tool-1", content: "ok"},
            ],
        },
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

/**
 * 创建先派发双声 runner 再尝试 Shell 轮询的假 Claude 命令
 * @returns 假命令目录和后代进程标记
 */
function fakePlanReviewPollingClaudeDir(): {bin: string; descendantMarker: string} {
    const bin = mkdtempSync(join(tmpdir(), "parax-fake-plan-review-polling-"));
    const descendantMarker = join(bin, "descendant-survived");
    const runnerCommand = 'bun /runtime/bin/parax-plan-review-voices.ts high < "$OUTSIDE_VOICE_PROMPT_FILE"';
    const pollingCommand = 'while kill -0 "$(pgrep -f parax-plan-review-voices.ts)"; do sleep 1; done';
    const dispatch = JSON.stringify({
        type: "assistant",
        message: {
            content: [{
                type: "tool_use",
                id: "runner-dispatch",
                name: "Bash",
                input: {command: runnerCommand, run_in_background: true},
            }],
        },
    });
    const dispatchResult = JSON.stringify({
        type: "user",
        message: {
            content: [{type: "tool_result", tool_use_id: "runner-dispatch", content: "task-1"}],
        },
    });
    const polling = JSON.stringify({
        type: "assistant",
        message: {
            content: [{
                type: "tool_use",
                id: "runner-polling",
                name: "Bash",
                input: {command: pollingCommand},
            }],
        },
    });
    const script = [
        "#!/bin/sh",
        "cat >/dev/null",
        `echo '${dispatch}'`,
        `echo '${dispatchResult}'`,
        `(sleep 2; printf survived > ${JSON.stringify(descendantMarker)}) &`,
        "sleep 0.2",
        `echo '${polling}'`,
        "exec sleep 30",
        "",
    ].join("\n");
    const path = join(bin, "claude");
    writeFileSync(path, script);
    chmodSync(path, 0o755);
    return {bin, descendantMarker};
}

/**
 * 创建在同一输出块中发送触发事件与结果的假 Claude 命令
 * @returns 包含假命令的临时目录
 */
function fakeSameChunkClaudeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-fake-same-chunk-claude-"));
    const trigger = JSON.stringify({
        type: "assistant",
        parent_tool_use_id: null,
        message: {
            model: "fixture-response-model",
            content: [{type: "text", text: "SAME_CHUNK_TRIGGER"}],
        },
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

/**
 * 在隔离目录中运行指定的假命令
 * @param bin 包含假命令的临时目录
 * @param timeout 运行超时毫秒数
 * @param stopWhen 可选的提前终止判据
 * @returns 代理运行结果
 */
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

/**
 * 运行会在超时前输出错误结果的假命令
 * @returns 代理运行结果
 */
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

/**
 * 运行按阶段输出事件的假命令
 * @param stopWhen 可选的提前终止判据
 * @returns 代理运行结果
 */
async function run(stopWhen?: (visible: string) => boolean): ReturnType<typeof runSkill> {
    const bin = fakeClaudeDir();
    const cwd = mkdtempSync(join(tmpdir(), "parax-early-stop-cwd-"));
    try {
        return await runSkill({
            prompt: "irrelevant — the fake binary ignores it",
            workingDirectory: cwd,
            runtimeRoot: cwd,
            model: "fake-model",
            timeout: 2_000,
            ...(stopWhen === undefined ? {} : {stopWhen}),
            env: {PATH: `${bin}:${process.env["PATH"] ?? ""}`},
        });
    } finally {
        rmSync(bin, {recursive: true, force: true});
        rmSync(cwd, {recursive: true, force: true});
    }
}

describe("runSkill early termination", () => {
    test("stops after observing the terminal marker", async () => {
        const started = Date.now();
        const result = await run((visible) => visible.includes("**Phase 3 complete.**"));
        const elapsed = Date.now() - started;

        expect(result.exitReason, "Early termination was classified incorrectly")
            .toBe("stopped_early");
        expect(result.usageReported, "Missing usage was reported as actual zero usage").toBe(false);
        expect(elapsed, `The fake process ran too long: ${elapsed}ms`).toBeLessThan(15_000);
        expect(result.output === "" || typeof result.output === "string").toBe(true);
        const texts = result.transcript.flatMap((event) => {
            const message = event["message"] as {content?: unknown[]} | undefined;
            return (message?.content ?? []).flatMap((item) => {
                const block = item as {type?: string; text?: string};
                return block.type === "text" && block.text ? [block.text] : [];
            });
        });
        expect(texts, "Early termination discarded received transcript events").toEqual([
            "**Phase 1 complete.** first",
            "**Phase 2 complete.** second",
            "**Phase 3 complete.** third",
        ]);
    }, 60_000);

    test("times out when the early-stop predicate never matches", async () => {
        const result = await run((visible) => visible.includes("this text never appears"));
        expect(result.exitReason, "An unmatched predicate was classified as early termination")
            .toBe("timeout");
    }, 60_000);

    test("waits for a matching successful tool result", async () => {
        const result = await runFake(
            fakeToolResultClaudeDir(),
            2_000,
            (_visible, calls) => calls.some((call) =>
                call.toolUseId === "tool-1" && call.resultStatus === "success"
            ),
        );
        expect(result.exitReason, "The live predicate missed the matching tool result")
            .toBe("stopped_early");
        expect(result.toolCalls).toContainEqual({
            tool: "Read",
            input: {file_path: "/fixture"},
            resultStatus: "success",
            output: "ok",
            toolUseId: "tool-1",
        });
    }, 10_000);

    test("stops when Plan Review waits through shell process polling", async () => {
        const fx = fakePlanReviewPollingClaudeDir();
        const cwd = mkdtempSync(join(tmpdir(), "parax-plan-review-polling-cwd-"));
        const legalDispatch = {
            toolCalls: [{
                tool: "Bash",
                input: {
                    command: 'bun /runtime/bin/parax-plan-review-voices.ts high < "$OUTSIDE_VOICE_PROMPT_FILE"',
                    run_in_background: true,
                },
                resultStatus: "success" as const,
            }],
        };
        expect(planReviewRunnerPollingCommands(legalDispatch)).toEqual([]);

        let detected: string[] = [];
        const started = Date.now();
        try {
            const result = await runSkill({
                prompt: "irrelevant — the fake binary ignores it",
                workingDirectory: cwd,
                runtimeRoot: cwd,
                model: "fake-model",
                timeout: 5_000,
                stopWhen: (_visible, calls) => {
                    detected = planReviewRunnerPollingCommands({toolCalls: calls});
                    return detected.length > 0;
                },
                env: {PATH: `${fx.bin}:${process.env["PATH"] ?? ""}`},
            });
            const elapsed = Date.now() - started;

            expect(result.exitReason).toBe("stopped_early");
            expect(elapsed, `Polling did not stop promptly: ${elapsed}ms`).toBeLessThan(15_000);
            expect(detected).toEqual([
                'while kill -0 "$(pgrep -f parax-plan-review-voices.ts)"; do sleep 1; done',
            ]);
            await Bun.sleep(2_500);
            expect(existsSync(fx.descendantMarker), "The stopped session left its descendant alive")
                .toBe(false);
        } finally {
            rmSync(fx.bin, {recursive: true, force: true});
            rmSync(cwd, {recursive: true, force: true});
        }
    }, 20_000);

    test("retains complete lines already received in the triggering chunk", async () => {
        const result = await runFake(
            fakeSameChunkClaudeDir(),
            5_000,
            (visible) => visible.includes("SAME_CHUNK_TRIGGER"),
        );
        expect(result.exitReason).toBe("stopped_early");
        expect(
            result.transcript.some((event) => event["type"] === "result"),
            "A complete result line in the triggering chunk was discarded",
        ).toBe(true);
        expect(result.output).toBe("COMPLETE_METADATA");
        expect(result.costUsd).toBe(0.125);
        expect(result.turnsUsed).toBe(3);
        expect(result.usageReported).toBe(true);
        expect(result.model).toBe("fixture-response-model");
    }, 10_000);

    test("preserves timeout attribution after receiving an error result", async () => {
        const result = await runTimeoutResult();
        expect(
            result.transcript.some((event) =>
                event["type"] === "result" && event["subtype"] === "error_during_execution"
            ),
            "The synthetic error result did not reach the transcript",
        ).toBe(true);
        expect(result.exitReason, "The hard timeout was masked by an earlier error result")
            .toBe("timeout");
        expect(result.model, "The requested model was reported as the response model")
            .toBe("unknown");
    }, 10_000);

    test("preserves timeout behavior when no predicate is supplied", async () => {
        const result = await run();
        expect(result.exitReason).toBe("timeout");
    }, 60_000);
});
