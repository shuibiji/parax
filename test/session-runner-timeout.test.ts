/**
 * @fileoverview 验证会话运行器在超时和提前结束时清理完整进程树
 */
import {afterAll, afterEach, beforeEach, describe, expect, test} from "bun:test";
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
import {join} from "node:path";
import {runSkill} from "./helpers/session-runner.ts";

// 子进程自然退出前保持管道打开的时间
const LINGER_MS = 12_000;

// 假 CLI 和进程编号文件均位于隔离目录
const root = mkdtempSync(join(tmpdir(), "parax-session-runner-timeout-"));
const bin = join(root, "bin");
const work = join(root, "work");
const cliPidFile = join(root, "claude.pid");
const childPidFile = join(root, "child.pid");

mkdirSync(bin);
mkdirSync(work);
const fakeClaude = join(bin, "claude");
writeFileSync(fakeClaude, `#!/bin/sh
if [ "$PARAX_TEST_IGNORE_TERM" = 1 ]; then
    trap '' TERM
fi
printf '%s' "$$" > "$PARAX_TEST_CLAUDE_PID"
echo '{"type":"system","subtype":"init"}'
sleep ${LINGER_MS / 1_000} &
printf '%s' "$!" > "$PARAX_TEST_CHILD_PID"
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"fake-1","name":"Read","input":{"file_path":"fixture"}}]}}'
exec sleep ${LINGER_MS / 1_000}
`);
chmodSync(fakeClaude, 0o755);

/**
 * 终止文件中记录的进程
 * @param file 进程编号文件
 */
function stopRecordedProcess(file: string): void {
    if (!existsSync(file)) {
        return;
    }
    const pid = Number(readFileSync(file, "utf8"));
    if (!Number.isInteger(pid) || pid <= 1) {
        return;
    }
    try {
        process.kill(pid, "SIGKILL");
    } catch {
        // 进程已经退出
    }
}

/**
 * 检查文件中记录的进程是否仍存活
 * @param file 进程编号文件
 * @returns 进程存活状态
 */
function recordedProcessIsAlive(file: string): boolean {
    if (!existsSync(file)) {
        return false;
    }
    const pid = Number(readFileSync(file, "utf8"));
    if (!Number.isInteger(pid) || pid <= 1) {
        return false;
    }
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code !== "ESRCH";
    }
}

/**
 * 等待文件中记录的进程退出
 * @param file 进程编号文件
 * @returns 是否在期限内退出
 */
async function waitForRecordedProcessExit(file: string): Promise<boolean> {
    for (let attempt = 0; attempt < 100; attempt++) {
        if (!recordedProcessIsAlive(file)) {
            return true;
        }
        await Bun.sleep(20);
    }
    return false;
}

beforeEach(() => {
    rmSync(cliPidFile, {force: true});
    rmSync(childPidFile, {force: true});
});

afterEach(() => {
    stopRecordedProcess(childPidFile);
    stopRecordedProcess(cliPidFile);
});

afterAll(() => {
    rmSync(root, {recursive: true, force: true});
});

describe.skipIf(process.platform === "win32")("session runner process cleanup", () => {
    test.each(["0", "1"])("enforces the deadline with a pipe-holding descendant (ignore TERM: %s)", async (ignoreTerm) => {
        const started = Date.now();
        const result = await runSkill({
            prompt: "fixture prompt",
            workingDirectory: work,
            runtimeRoot: work,
            model: "fixture-model",
            timeout: 300,
            credentials: "none",
            env: {
                PATH: `${bin}:${process.env.PATH ?? ""}`,
                PARAX_TEST_IGNORE_TERM: ignoreTerm,
                PARAX_TEST_CLAUDE_PID: cliPidFile,
                PARAX_TEST_CHILD_PID: childPidFile,
            },
        });
        const wall = Date.now() - started;
        expect(result.exitReason).toBe("timeout");
        expect(result.transcript.some((event) => event["type"] === "assistant")).toBe(true);
        expect(wall, "runner waited for the pipe-holding descendant to exit naturally")
            .toBeLessThan(8_000);
        expect(await waitForRecordedProcessExit(cliPidFile), "timed-out CLI process survived")
            .toBe(true);
        expect(await waitForRecordedProcessExit(childPidFile), "timed-out descendant survived")
            .toBe(true);
    }, 15_000);

    test("early stop terminates the CLI and its pipe-holding descendant", async () => {
        const started = Date.now();
        const result = await runSkill({
            prompt: "fixture prompt",
            workingDirectory: work,
            runtimeRoot: work,
            model: "fixture-model",
            timeout: 10_000,
            credentials: "none",
            env: {
                PATH: `${bin}:${process.env.PATH ?? ""}`,
                PARAX_TEST_CLAUDE_PID: cliPidFile,
                PARAX_TEST_CHILD_PID: childPidFile,
            },
            /**
             * 在读取调用出现后提前结束
             * @param _visible 当前可见输出
             * @param calls 已记录的工具调用
             * @returns 是否应提前结束
             */
            stopWhen: (_visible, calls) => calls.some((call) => call.tool === "Read"),
        });
        const wall = Date.now() - started;
        expect(result.exitReason).toBe("stopped_early");
        expect(result.transcript.some((event) => event["type"] === "assistant")).toBe(true);
        expect(wall, "early stop waited for the descendant's natural exit").toBeLessThan(8_000);
        expect(await waitForRecordedProcessExit(cliPidFile), "early-stopped CLI process survived")
            .toBe(true);
        expect(await waitForRecordedProcessExit(childPidFile), "early-stopped descendant survived")
            .toBe(true);
    }, 15_000);
});
