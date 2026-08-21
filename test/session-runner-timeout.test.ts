import {afterAll, afterEach, beforeEach, describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {runSkill} from "./helpers/session-runner.ts";

/**
 * 免费回归：本地假 claude，不调用模型。
 *
 * 方法与 gstack `test/session-runner-timeout.test.ts` 相同：假 CLI 被终止后，留下一个
 * 继续持有 stdout/stderr 的后代进程。parax 还会记录两个 PID，并要求超时与提前收工
 * 两条路径都终止完整进程树。
 */
const LINGER_MS = 12_000;

const root = mkdtempSync(join(tmpdir(), "parax-session-runner-timeout-"));
const bin = join(root, "bin");
const work = join(root, "work");
const cliPidFile = join(root, "claude.pid");
const childPidFile = join(root, "child.pid");

mkdirSync(bin);
mkdirSync(work);
const fakeClaude = join(bin, "claude");
writeFileSync(fakeClaude, `#!/bin/sh
printf '%s' "$$" > "$PARAX_TEST_CLAUDE_PID"
echo '{"type":"system","subtype":"init"}'
sleep ${LINGER_MS / 1_000} &
printf '%s' "$!" > "$PARAX_TEST_CHILD_PID"
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"fake-1","name":"Read","input":{"file_path":"fixture"}}]}}'
exec sleep ${LINGER_MS / 1_000}
`);
chmodSync(fakeClaude, 0o755);

function stopRecordedProcess(file: string): void {
    if (!existsSync(file)) { return; }
    const pid = Number(readFileSync(file, "utf8"));
    if (!Number.isInteger(pid) || pid <= 1) { return; }
    try { process.kill(pid, "SIGTERM"); } catch { /* 已退出 */ }
}

function recordedProcessIsAlive(file: string): boolean {
    if (!existsSync(file)) { return false; }
    const pid = Number(readFileSync(file, "utf8"));
    if (!Number.isInteger(pid) || pid <= 1) { return false; }
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code !== "ESRCH";
    }
}

async function waitForRecordedProcessExit(file: string): Promise<boolean> {
    for (let attempt = 0; attempt < 100; attempt++) {
        if (!recordedProcessIsAlive(file)) { return true; }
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

describe.skipIf(process.platform === "win32")("session-runner 超时收尾", () => {
    test("假 claude 留下持管道子进程时仍及时返回并保留转录", async () => {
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
                PARAX_TEST_CLAUDE_PID: cliPidFile,
                PARAX_TEST_CHILD_PID: childPidFile,
            },
        });
        const wall = Date.now() - started;

        expect(result.exitReason).toBe("timeout");
        expect(result.transcript.some((event) => event["type"] === "assistant")).toBe(true);
        expect(wall, "runner 等到持管道子进程自然退出，内部 timeout 没有真正收尾")
            .toBeLessThan(8_000);
        expect(await waitForRecordedProcessExit(cliPidFile), "timed-out CLI process survived").toBe(true);
        expect(await waitForRecordedProcessExit(childPidFile), "timed-out descendant survived").toBe(true);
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
            stopWhen: (_visible, calls) => calls.some((call) => call.tool === "Read"),
        });
        const wall = Date.now() - started;

        expect(result.exitReason).toBe("stopped_early");
        expect(result.transcript.some((event) => event["type"] === "assistant")).toBe(true);
        expect(wall, "early stop waited for the descendant's natural exit").toBeLessThan(8_000);
        expect(await waitForRecordedProcessExit(cliPidFile), "early-stopped CLI process survived").toBe(true);
        expect(await waitForRecordedProcessExit(childPidFile), "early-stopped descendant survived").toBe(true);
    }, 15_000);
});
