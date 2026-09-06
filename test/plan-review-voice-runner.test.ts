/**
 * @fileoverview 验证 Plan Review 双声运行器的封闭输入、顺序和无进展终止规则
 */

import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const RUNNER = join(ROOT, "bin", "parax-plan-review-voices.ts");

interface ReviewerResult {
    status: string;
    agent_text: string;
    reason: string;
    model_events: number;
    tool_events: number;
    assistant_messages: number;
}

interface VoiceResult {
    status: string;
    source: string;
    prompt_bytes: number;
    claude: ReviewerResult;
    codex: ReviewerResult;
}

interface Fixture {
    root: string;
    bin: string;
    capture: string;
    env: Record<string, string>;
}

const roots: string[] = [];

/**
 * 写入可执行的 Bun 测试替身
 * @param path 文件路径
 * @param body 脚本正文
 */
function writeExecutable(path: string, body: string): void {
    writeFileSync(path, `#!/usr/bin/env bun\n${body}`);
    chmodSync(path, 0o755);
}

/**
 * 创建隔离的双声命令环境
 * @param claudeBody Claude 测试替身正文
 * @param codexBody Codex 测试替身正文
 * @param idleTimeoutMs 无进展超时
 * @returns 隔离目录和进程环境
 */
function fixture(
    claudeBody: string,
    codexBody: string,
    idleTimeoutMs = 1_000,
): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-plan-review-voices-"));
    roots.push(root);
    const bin = join(root, "bin");
    const capture = join(root, "capture");
    const home = join(root, "home");
    const state = join(root, "state");
    const temp = join(root, "tmp");
    for (const path of [bin, capture, home, state, temp]) {
        mkdirSync(path, {recursive: true});
    }
    writeExecutable(join(bin, "claude"), claudeBody);
    writeExecutable(join(bin, "codex"), codexBody);
    return {
        root,
        bin,
        capture,
        env: {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: state,
            TMPDIR: temp,
            CAPTURE_DIR: capture,
            REPO_ROOT: join(root, "repository-must-not-be-opened"),
            PARAX_CODEX_EXPLICIT: "1",
            PARAX_PLAN_REVIEW_IDLE_TIMEOUT_MS: String(idleTimeoutMs),
            PATH: `${bin}${delimiter}${process.env.PATH ?? "/usr/bin:/bin"}`,
        } as Record<string, string>,
    };
}

/**
 * 运行双声命令并解析唯一结果
 * @param fx 隔离测试环境
 * @param prompt 封闭评审输入
 * @param host 当前宿主
 * @returns 双声标准化结果
 */
function run(fx: Fixture, prompt: string, host = "claude"): VoiceResult {
    const result = Bun.spawnSync(["bun", RUNNER, "high", host], {
        cwd: fx.root,
        env: fx.env,
        stdin: Buffer.from(prompt),
        stdout: "pipe",
        stderr: "pipe",
        timeout: 5_000,
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return JSON.parse(result.stdout.toString()) as VoiceResult;
}

/**
 * 等待测试替身写出同步标记
 * @param path 标记文件
 */
async function waitForPath(path: string): Promise<void> {
    const deadline = Date.now() + 2_000;
    while (!existsSync(path)) {
        if (Date.now() >= deadline) {
            throw new Error(`Timed out waiting for ${path}`);
        }
        await Bun.sleep(10);
    }
}

/**
 * 返回立即完成的 Claude 事件脚本
 * @param text 最终评审文本
 * @returns Bun 脚本正文
 */
function successfulClaude(text: string): string {
    return `
import {appendFileSync, writeFileSync} from "node:fs";
const prompt = await Bun.stdin.text();
writeFileSync(process.env.CAPTURE_DIR + "/claude.stdin", prompt);
writeFileSync(process.env.CAPTURE_DIR + "/claude.argv", JSON.stringify(process.argv.slice(2)));
appendFileSync(process.env.CAPTURE_DIR + "/order", "claude-start\\n");
console.log(JSON.stringify({type: "stream_event", event: {type: "message_start", message: {id: "msg-1"}}}));
console.log(JSON.stringify({type: "stream_event", event: {type: "content_block_delta", delta: {type: "text_delta", text: ${JSON.stringify(text)}}}}));
console.log(JSON.stringify({type: "assistant", message: {id: "msg-1", content: [{type: "text", text: ${JSON.stringify(text)}}]}}));
console.log(JSON.stringify({type: "result", subtype: "success", is_error: false, result: ${JSON.stringify(text)}}));
appendFileSync(process.env.CAPTURE_DIR + "/order", "claude-end\\n");
`;
}

/**
 * 返回立即完成的 Codex 事件脚本
 * @param text 最终评审文本
 * @returns Bun 脚本正文
 */
function successfulCodex(text: string): string {
    return `
import {appendFileSync, writeFileSync} from "node:fs";
const prompt = await Bun.stdin.text();
writeFileSync(process.env.CAPTURE_DIR + "/codex.stdin", prompt);
writeFileSync(process.env.CAPTURE_DIR + "/codex.argv", JSON.stringify(process.argv.slice(2)));
appendFileSync(process.env.CAPTURE_DIR + "/order", "codex-start\\n");
console.log(JSON.stringify({type: "thread.started", thread_id: "thread-1"}));
console.log(JSON.stringify({type: "turn.started"}));
console.log(JSON.stringify({type: "item.completed", item: {type: "agent_message", text: ${JSON.stringify(text)}}}));
console.log(JSON.stringify({type: "turn.completed", usage: {input_tokens: 1, output_tokens: 1}}));
appendFileSync(process.env.CAPTURE_DIR + "/order", "codex-end\\n");
`;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Plan Review outside-voice runner", () => {
    test("passes one byte-identical closed prompt to Claude then Codex with tools disabled", () => {
        const fx = fixture(successfulClaude("Claude finding"), successfulCodex("Codex finding"));
        const prompt = "repository: /fixture/repo\nplan: åß中\n";
        const result = run(fx, prompt);

        expect(result.status).toBe("completed");
        expect(result.source).toBe("codex+subagent");
        expect(result.prompt_bytes).toBe(Buffer.byteLength(prompt));
        expect(result.claude.status).toBe("ok");
        expect(result.codex.status).toBe("ok");
        expect(result.claude.tool_events).toBe(0);
        expect(result.codex.tool_events).toBe(0);
        expect(readFileSync(join(fx.capture, "claude.stdin"), "utf8")).toBe(prompt);
        expect(readFileSync(join(fx.capture, "codex.stdin"), "utf8")).toBe(prompt);
        expect(readFileSync(join(fx.capture, "order"), "utf8")).toBe(
            "claude-start\nclaude-end\ncodex-start\ncodex-end\n",
        );

        const claudeArgs = JSON.parse(
            readFileSync(join(fx.capture, "claude.argv"), "utf8"),
        ) as string[];
        expect(claudeArgs[claudeArgs.indexOf("--tools") + 1]).toBe("");
        expect(claudeArgs).toContain("--safe-mode");
        expect(claudeArgs).toContain("--strict-mcp-config");
        expect(claudeArgs).toContain("--disable-slash-commands");
        expect(claudeArgs).toContain("--no-session-persistence");

        const codexArgs = JSON.parse(
            readFileSync(join(fx.capture, "codex.argv"), "utf8"),
        ) as string[];
        const disabled = codexArgs.flatMap((value, index) => (
            codexArgs[index - 1] === "--disable" ? [value] : []
        ));
        expect(disabled).toEqual(expect.arrayContaining([
            "shell_tool",
            "unified_exec",
            "multi_agent",
            "apps",
            "browser_use",
            "computer_use",
            "view_image",
        ]));
        expect(codexArgs).toContain("--ignore-rules");
        expect(codexArgs).toContain("--ephemeral");
        expect(codexArgs).toContain("tools.web_search=false");
        expect(codexArgs).toContain("mcp_servers={}");
        expect(codexArgs[codexArgs.indexOf("-C") + 1]).not.toBe(fx.env.REPO_ROOT);
    });

    test("Codex host runs fresh Claude without recursively starting Codex", () => {
        const fx = fixture(successfulClaude("Claude finding"), successfulCodex("must not run"));
        const result = run(fx, "closed evidence", "codex");

        expect(result.source).toBe("subagent-only");
        expect(result.claude.status).toBe("ok");
        expect(result.codex.status).toBe("unavailable");
        expect(result.codex.reason).toBe("current Codex host cannot review itself");
        expect(readFileSync(join(fx.capture, "order"), "utf8")).toBe(
            "claude-start\nclaude-end\n",
        );
        expect(existsSync(join(fx.capture, "codex.stdin"))).toBe(false);
    });

    test("resets each inactivity clock only for attributable model events", () => {
        const delayedClaude = `
const prompt = await Bun.stdin.text();
for (const text of ["a", "b", "c", "d"]) {
    console.log(JSON.stringify({type: "stream_event", event: {type: "content_block_delta", delta: {type: "thinking_delta", thinking: text}}}));
    await Bun.sleep(75);
}
console.log(JSON.stringify({type: "assistant", message: {id: "msg-1", content: [{type: "text", text: "Claude complete"}]}}));
console.log(JSON.stringify({type: "result", subtype: "success", is_error: false, result: "Claude complete"}));
`;
        const delayedCodex = `
const prompt = await Bun.stdin.text();
for (const text of ["a", "b", "c", "d"]) {
    console.log(JSON.stringify({type: "item.completed", item: {type: "reasoning", text}}));
    await Bun.sleep(75);
}
console.log(JSON.stringify({type: "item.completed", item: {type: "agent_message", text: "Codex complete"}}));
console.log(JSON.stringify({type: "turn.completed"}));
`;
        const result = run(fixture(delayedClaude, delayedCodex, 180), "closed evidence");

        expect(result.source).toBe("codex+subagent");
        expect(result.claude.status).toBe("ok");
        expect(result.codex.status).toBe("ok");
        expect(result.claude.model_events).toBeGreaterThanOrEqual(4);
        expect(result.codex.model_events).toBeGreaterThanOrEqual(4);
    });

    test("ignores ordinary logs, discards partial output, and terminates descendants", async () => {
        const stalledClaude = `
import {spawn} from "node:child_process";
const prompt = await Bun.stdin.text();
spawn(process.execPath, ["-e", "setTimeout(() => require('node:fs').writeFileSync(process.env.MARKER, 'orphan'), 450)"], {stdio: "ignore"});
console.log(JSON.stringify({type: "stream_event", event: {type: "content_block_delta", delta: {type: "text_delta", text: "partial"}}}));
for (;;) {
    console.log(JSON.stringify({type: "system", subtype: "keepalive"}));
    console.error("still alive");
    await Bun.sleep(30);
}
`;
        const fx = fixture(stalledClaude, successfulCodex("Codex survives"), 120);
        const marker = join(fx.root, "orphan-marker");
        fx.env.MARKER = marker;
        const result = run(fx, "closed evidence");

        expect(result.claude.status).toBe("timeout");
        expect(result.claude.agent_text).toBe("");
        expect(result.claude.model_events).toBe(1);
        expect(result.codex.status).toBe("ok");
        expect(result.source).toBe("codex-only");
        await Bun.sleep(550);
        expect(existsSync(marker)).toBe(false);
    });

    test("terminates the active reviewer tree when the runner receives a signal", async () => {
        const runningClaude = `
import {spawn} from "node:child_process";
import {writeFileSync} from "node:fs";
const prompt = await Bun.stdin.text();
writeFileSync(process.env.CAPTURE_DIR + "/claude-started", "ready");
spawn(process.execPath, ["-e", "setTimeout(() => require('node:fs').writeFileSync(process.env.MARKER, 'orphan'), 450)"], {stdio: "ignore"});
for (;;) {
    await Bun.sleep(30);
}
`;
        const fx = fixture(runningClaude, successfulCodex("must not run"), 2_000);
        const marker = join(fx.root, "signal-orphan-marker");
        fx.env.MARKER = marker;
        const proc = Bun.spawn(["bun", RUNNER, "high"], {
            cwd: fx.root,
            env: fx.env,
            stdin: Buffer.from("closed evidence"),
            stdout: "pipe",
            stderr: "pipe",
        });
        await waitForPath(join(fx.capture, "claude-started"));
        proc.kill("SIGTERM");

        expect(await proc.exited).toBe(143);
        await Bun.sleep(550);
        expect(existsSync(marker)).toBe(false);
        expect(existsSync(join(fx.capture, "codex.stdin"))).toBe(false);
    });

    test("rejects any reviewer tool event even when a final answer follows", () => {
        const claudeToolUse = `
const prompt = await Bun.stdin.text();
console.log(JSON.stringify({type: "assistant", message: {id: "msg-1", content: [{type: "tool_use", name: "Read", input: {file_path: "/repo/file"}}]}}));
console.log(JSON.stringify({type: "result", subtype: "success", is_error: false, result: "must not survive"}));
`;
        const codexToolUse = `
const prompt = await Bun.stdin.text();
console.log(JSON.stringify({type: "item.completed", item: {type: "command_execution", command: "pwd"}}));
console.log(JSON.stringify({type: "item.completed", item: {type: "agent_message", text: "must not survive"}}));
console.log(JSON.stringify({type: "turn.completed"}));
`;
        const result = run(fixture(claudeToolUse, codexToolUse), "closed evidence");

        expect(result.source).toBe("unavailable");
        expect(result.claude.status).toBe("tool_violation");
        expect(result.codex.status).toBe("tool_violation");
        expect(result.claude.agent_text).toBe("");
        expect(result.codex.agent_text).toBe("");
        expect(result.claude.tool_events).toBe(1);
        expect(result.codex.tool_events).toBe(1);
    });
});
