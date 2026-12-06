/**
 * @fileoverview 验证付费评测选择命令不会静默执行高成本路径
 */

import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {E2E_TOUCHFILES} from "./helpers/touchfiles.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

// 付费评测选择命令
const CLI = join(ROOT, "scripts", "test-select.ts");

/**
 * 在禁用付费评测的环境中运行选择命令
 * @param args 命令行参数
 * @returns 退出码和标准输出错误输出
 */
function run(...args: string[]): {code: number; out: string; err: string} {
    const result = spawnSync("bun", [CLI, ...args], {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 60_000,
        // 明确清空付费评测开关避免测试意外执行真实评测
        env: {...process.env, PARAX_EVALS: ""},
    });
    return {code: result.status ?? -1, out: result.stdout ?? "", err: result.stderr ?? ""};
}

describe("test selection cost gates", () => {
    test("rejects an unknown option with exit code two", () => {
        const result = run("--nope");
        expect(result.code, "Unknown option did not return exit code two").toBe(2);
        expect(result.err, "Error did not identify the unknown option").toContain("--nope");
    });

    test("rejects an invalid tier and lists valid tiers", () => {
        const result = run("--tier", "expensive");
        expect(result.code).toBe(2);
        expect(result.err).toContain("gate");
        expect(result.err).toContain("periodic");
    });

    test("previews all registered files in order and identifies the paid action", () => {
        const result = run("--all");
        const files = Object.keys(E2E_TOUCHFILES);
        expect(result.code).toBe(0);
        expect(result.out).toContain(`Selected ${files.length}/${files.length} `);
        expect(result.out.split("\n").filter((line) => line.startsWith("  -> ")))
            .toEqual(files.map((file) => `  -> ${file}`));
        expect(result.out).toContain("(Preview only. Add --run to execute paid tests.)");
    });

    test("rejects malformed arguments before selection or execution", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-select-invalid-"));
        const marker = join(sandbox, "called");
        try {
            writeFileSync(join(sandbox, "bun"), '#!/bin/sh\ntouch "$TEST_SELECT_MARKER"\n', {mode: 0o755});
            for (const args of [
                ["--base", "--all", "--run"], ["--base"], ["--base", "--run"],
                ["--tier"], ["--tier", "--run"], ["--all", "--run", "extra"],
                ["--tier", "gate", "--tier", "bogus", "--all", "--run"],
            ]) {
                const result = spawnSync(process.execPath, [CLI, ...args], {
                    cwd: sandbox, encoding: "utf8",
                    env: {...process.env, PATH: `${sandbox}:${process.env.PATH}`, TEST_SELECT_MARKER: marker},
                });
                expect(existsSync(marker), args.join(" ")).toBe(false);
                expect(result.status, args.join(" ")).toBe(2);
                expect(result.stdout).toBe("");
            }
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });

    test("runs selected files once and preserves a failed exit status", () => {
        const sandbox = mkdtempSync(join(tmpdir(), "parax-select-run-"));
        const captured = join(sandbox, "args.txt");
        const capturedEnv = join(sandbox, "tier.txt");
        try {
            writeFileSync(join(sandbox, "bun"), `#!/bin/sh\nprintf '%s\\n' "$@" >> "$TEST_SELECT_ARGS_FILE"\nprintf '%s\\n' "$PARAX_EVALS" "$PARAX_EVALS_TIER" "$PARAX_EVALS_ALL" >> "$TEST_SELECT_ENV_FILE"\nexit 7\n`, {mode: 0o755});
            const result = spawnSync(process.execPath, [CLI, "--all", "--tier", "gate", "--run"], {
                cwd: sandbox,
                encoding: "utf8",
                timeout: 60_000,
                env: {
                    ...process.env, HOME: sandbox, TMPDIR: sandbox,
                    CLAUDE_CONFIG_DIR: join(sandbox, "claude"), CODEX_HOME: join(sandbox, "codex"),
                    PATH: `${sandbox}:${process.env.PATH ?? ""}`, TEST_SELECT_ARGS_FILE: captured,
                    TEST_SELECT_ENV_FILE: capturedEnv, PARAX_EVALS_ALL: "1", PARAX_EVALS: "",
                },
            });
            expect(result.status, result.stderr).toBe(7);
            expect(readFileSync(capturedEnv, "utf8")).toBe("1\ngate\n\n");
            expect(readFileSync(captured, "utf8").trimEnd().split("\n"))
                .toEqual(["test", ...Object.keys(E2E_TOUCHFILES)]);
        } finally {
            rmSync(sandbox, {recursive: true, force: true});
        }
    });

    test("help exits zero and lists every option", () => {
        const result = run("--help");
        expect(result.code).toBe(0);
        for (const flag of ["--run", "--all", "--tier", "--base"]) {
            expect(result.out, `Help did not list ${flag}`).toContain(flag);
        }
    });

    test("an unresolved base ref returns exit code one", () => {
        // 缺失基线与没有改动是相反结论
        const result = run("--base", "refs/heads/definitely-not-a-real-branch-xyz");
        expect(
            result.code,
            `Missing base should return one, got ${result.code}. Error: ${result.err}`,
        ).toBe(1);
        expect(result.err, "Error did not distinguish an unresolved selection").toContain("not 'no changes'");
        expect(result.out, "Command incorrectly reported an empty selection").not.toContain("No tests selected");
    });
});
