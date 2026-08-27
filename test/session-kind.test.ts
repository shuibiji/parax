/**
 * @fileoverview 验证会话类型探测的优先级和安全兜底
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";

const SCRIPT = join(import.meta.dir, "..", "bin", "parax-session-kind.ts");

/**
 * 在干净环境中运行会话类型探测器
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
    test("explicit override accepts all three values with highest precedence", () => {
        for (const value of ["spawned", "headless", "interactive"]) {
            const result = kind({
                PARAX_SESSION_KIND: value,
                CLAUDE_CODE_ENTRYPOINT: "cli",
                CI: "1",
            });
            expect(result).toEqual({exitCode: 0, stdout: value, stderr: ""});
        }
    });

    test("CLI entrypoint takes precedence over CI", () => {
        expect(kind({CLAUDE_CODE_ENTRYPOINT: "cli", CI: "1"})).toEqual({
            exitCode: 0,
            stdout: "interactive",
            stderr: "",
        });
    });

    test("CI markers classify an unattended host as headless", () => {
        expect(kind({CI: "1"}).stdout).toBe("headless");
        expect(kind({GITHUB_ACTIONS: "true"}).stdout).toBe("headless");
    });

    test("invalid or empty overrides fall through to later detection", () => {
        expect(kind({PARAX_SESSION_KIND: "batch", CI: "1"}).stdout).toBe("headless");
        expect(kind({PARAX_SESSION_KIND: "", GITHUB_ACTIONS: "1"}).stdout).toBe("headless");
    });

    test("an empty environment safely defaults to interactive", () => {
        expect(kind({})).toEqual({exitCode: 0, stdout: "interactive", stderr: ""});
    });
});
