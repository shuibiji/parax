/**
 * @fileoverview 验证会话类型只输出 spawned 或 interactive
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";

const SCRIPT = join(import.meta.dir, "..", "bin", "parax-session-kind.ts");

/**
 * 在只带指定变量的环境里运行会话类型脚本
 * @param env 额外环境变量
 * @returns 子进程结果
 */
function kind(env: Record<string, string>): {exitCode: number; stdout: string; stderr: string} {
    const result = Bun.spawnSync([process.execPath, SCRIPT], {
        env: {PATH: process.env.PATH ?? "/usr/bin:/bin", ...env},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

describe("parax-session-kind", () => {
    test("explicit spawned marker prints spawned", () => {
        expect(kind({PARAX_SESSION_KIND: "spawned"})).toEqual({exitCode: 0, stdout: "spawned", stderr: ""});
    });

    test("bare environment prints interactive", () => {
        expect(kind({})).toEqual({exitCode: 0, stdout: "interactive", stderr: ""});
    });

    test("any other marker or CI variable still prints interactive", () => {
        const envs: Array<Record<string, string>> = [
            {PARAX_SESSION_KIND: "headless"},
            {PARAX_SESSION_KIND: ""},
            {CI: "1"},
            {GITHUB_ACTIONS: "true"},
            {CLAUDE_CODE_ENTRYPOINT: "sdk-ts"},
        ];
        for (const env of envs) {
            expect(kind(env).stdout).toBe("interactive");
        }
    });
});
