import {afterAll, describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {runSkill} from "./helpers/session-runner.ts";

/**
 * 免费回归：本地假 claude，不调用模型。
 *
 * 测法来自 gstack `test/session-runner-timeout.test.ts`：假 CLI 在被杀后留一个
 * 持有 stdout/stderr 管道的子进程；runner 必须在内部 timeout 后及时返回，并保留
 * timeout 前已经收到的转录。这里额外记录 PID，结尾主动清掉仍存活的假进程。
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
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"fake-1","name":"Read","input":{"file_path":"fixture"}}]}}'
sleep ${LINGER_MS / 1_000} &
printf '%s' "$!" > "$PARAX_TEST_CHILD_PID"
exec sleep ${LINGER_MS / 1_000}
`);
chmodSync(fakeClaude, 0o755);

function stopRecordedProcess(file: string): void {
    if (!existsSync(file)) { return; }
    const pid = Number(readFileSync(file, "utf8"));
    if (!Number.isInteger(pid) || pid <= 1) { return; }
    try { process.kill(pid, "SIGTERM"); } catch { /* 已退出 */ }
}

afterAll(() => {
    stopRecordedProcess(childPidFile);
    stopRecordedProcess(cliPidFile);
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
    }, 15_000);
});
