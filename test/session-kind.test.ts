/**
 * @fileoverview 会话类型探测的黑盒契约。子进程环境从空白重建，避免当前 Claude/CI
 * 会话变量泄进分类结果。
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";

const SCRIPT = join(import.meta.dir, "..", "bin", "parax-session-kind.ts");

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
    test("显式覆盖接受全部三个合法值且优先级最高", () => {
        for (const value of ["spawned", "headless", "interactive"]) {
            const result = kind({
                PARAX_SESSION_KIND: value,
                CLAUDE_CODE_ENTRYPOINT: "cli",
                CI: "1",
            });
            expect(result).toEqual({exitCode: 0, stdout: value, stderr: ""});
        }
    });

    test("CLI 入口压过 CI 标记,仍判 interactive", () => {
        expect(kind({CLAUDE_CODE_ENTRYPOINT: "cli", CI: "1"})).toEqual({
            exitCode: 0,
            stdout: "interactive",
            stderr: "",
        });
    });

    test("CI 和 GITHUB_ACTIONS 在无人宿主时判 headless", () => {
        expect(kind({CI: "1"}).stdout).toBe("headless");
        expect(kind({GITHUB_ACTIONS: "true"}).stdout).toBe("headless");
    });

    test("非法或空显式值不生效,继续走后续探测", () => {
        expect(kind({PARAX_SESSION_KIND: "batch", CI: "1"}).stdout).toBe("headless");
        expect(kind({PARAX_SESSION_KIND: "", GITHUB_ACTIONS: "1"}).stdout).toBe("headless");
    });

    test("空白环境安全兜底 interactive 并正常退出", () => {
        expect(kind({})).toEqual({exitCode: 0, stdout: "interactive", stderr: ""});
    });
});
