/**
 * @fileoverview 验证会话运行器在超时和提前结束时清理完整进程树
 */
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, test} from "bun:test";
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
import {isProcessAlive} from "../lib/platform/process.ts";
import {runSkill} from "./helpers/session-runner.ts";

// 子进程自然退出前保持管道打开的时间
const LINGER_MS = 12_000;

/**
 * 读取夹具记录的进程号
 * @param file 进程编号文件
 */
function readRecordedPid(file: string): number {
    return existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;
}

/**
 * 终止文件中记录的进程
 * @param file 进程编号文件
 */
function stopRecordedProcess(file: string): void {
    const pid = readRecordedPid(file);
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
 * 等待指定进程退出
 * @param pid 夹具进程号
 */
async function waitForRecordedProcessExit(pid: number): Promise<boolean> {
    for (let attempt = 0; attempt < 100; attempt++) {
        if (!isProcessAlive(pid)) {
            return true;
        }
        await Bun.sleep(20);
    }
    return false;
}

describe.skipIf(process.platform === "win32")("session runner process cleanup", () => {
    let root: string;
    let bin: string;
    let work: string;
    let cliPidFile: string;
    let childPidFile: string;

    beforeAll(() => {
        root = mkdtempSync(join(tmpdir(), "parax-session-runner-timeout-"));
        bin = join(root, "bin");
        work = join(root, "work");
        cliPidFile = join(root, "claude.pid");
        childPidFile = join(root, "child.pid");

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
    });

    beforeEach(() => {
        rmSync(cliPidFile, {force: true});
        rmSync(childPidFile, {force: true});
    });

    afterEach(() => {
        stopRecordedProcess(childPidFile);
        stopRecordedProcess(cliPidFile);
    });

    afterAll(() => {
        if (root) {
            rmSync(root, {recursive: true, force: true});
        }
    });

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
        const cliPid = readRecordedPid(cliPidFile);
        const childPid = readRecordedPid(childPidFile);
        expect(cliPid).toBeGreaterThan(1);
        expect(childPid).toBeGreaterThan(1);
        expect(childPid).not.toBe(cliPid);
        expect(await waitForRecordedProcessExit(cliPid), "timed-out CLI process survived")
            .toBe(true);
        expect(await waitForRecordedProcessExit(childPid), "timed-out descendant survived")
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
        const cliPid = readRecordedPid(cliPidFile);
        const childPid = readRecordedPid(childPidFile);
        expect(cliPid).toBeGreaterThan(1);
        expect(childPid).toBeGreaterThan(1);
        expect(childPid).not.toBe(cliPid);
        expect(await waitForRecordedProcessExit(cliPid), "early-stopped CLI process survived")
            .toBe(true);
        expect(await waitForRecordedProcessExit(childPid), "early-stopped descendant survived")
            .toBe(true);
    }, 15_000);
});
