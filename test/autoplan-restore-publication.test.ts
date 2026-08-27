/**
 * @fileoverview 验证 Autoplan 恢复快照仅在完整写入后发布
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "autoplan", "SKILL.md.tmpl");
const GENERATED = join(ROOT, "skills", "autoplan", "SKILL.md");
const PLAN_BODY = "## Problem Statement\nKeep the saved requirement byte-for-byte.\n";
const dirs: string[] = [];

/**
 * 提取模板中的恢复快照脚本
 * @param text 模板正文
 * @returns Bash 片段
 */
function markedBash(text: string): string {
    const start = "# PARAX_AUTOPLAN_RESTORE_CAPTURE_BEGIN";
    const end = "# PARAX_AUTOPLAN_RESTORE_CAPTURE_END";
    const from = text.indexOf(start);
    const to = text.indexOf(end);
    expect(from, `${start} missing`).toBeGreaterThanOrEqual(0);
    expect(to, `${end} missing`).toBeGreaterThan(from);
    return text.slice(from, to + end.length);
}

/**
 * 解析脚本输出中的键值
 * @param stdout 标准输出
 * @returns 键值映射
 */
function values(stdout: string): Record<string, string> {
    return Object.fromEntries(stdout.trim().split("\n").filter((line) => line.includes("=")).map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1)];
    }));
}

/**
 * 创建隔离的 Autoplan 恢复仓库
 * @returns 仓库、家目录和计划路径
 */
function fixture(): {root: string; home: string; plan: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-autoplan-restore-"));
    dirs.push(root);
    const home = join(root, "home");
    mkdirSync(home);
    /**
     * 在夹具仓库中执行 Git 命令
     * @param args Git 参数
     */
    const git = (...args: string[]) => {
        const result = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 10_000});
        expect(result.status, result.stderr).toBe(0);
    };
    git("init", "-b", "main");
    git("config", "user.name", "autoplan fixture");
    git("config", "user.email", "autoplan@fixture.test");
    const plan = join(root, "plan.md");
    writeFileSync(plan, PLAN_BODY);
    git("add", "plan.md");
    git("commit", "-m", "seed");
    return {root, home, plan};
}

/**
 * 执行模板中的 Bash 片段
 * @param fx 测试夹具
 * @param block Bash 正文
 * @param extraEnv 环境变量覆盖值
 * @returns 子进程结果
 */
function runBlock(
    fx: {root: string; home: string; plan: string},
    block: string,
    extraEnv: Record<string, string> = {},
): {status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string} {
    const result = spawnSync("bash", ["-u", "-o", "pipefail", "-c", block], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {
            ...process.env,
            HOME: fx.home,
            PARAX_ROOT: ROOT,
            SLUG: "fixture-project",
            PLAN_FILE: fx.plan,
            ...extraEnv,
        },
    });
    return {
        status: result.status,
        signal: result.signal,
        stdout: result.stdout,
        stderr: result.stderr,
    };
}

/**
 * 创建会失败的 mv 命令
 * @param fx 测试夹具
 * @returns 环境变量和调用记录路径
 */
function failingMv(
    fx: {root: string; home: string; plan: string},
): {env: Record<string, string>; trace: string} {
    const bin = join(fx.root, "failing-mv-bin");
    const trace = join(fx.root, "mv.trace");
    mkdirSync(bin);
    writeFileSync(
        join(bin, "mv"),
        `#!/bin/sh\nprintf '%s\n' "$@" > "$PARAX_MV_TRACE"\nexit 73\n`,
        {mode: 0o755},
    );
    return {
        env: {PATH: `${bin}:${process.env.PATH ?? ""}`, PARAX_MV_TRACE: trace},
        trace,
    };
}

afterAll(() => {
    for (const dir of dirs) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("autoplan restore publication", () => {
    test("the template and generated skill execute one staged capture", () => {
        const template = readFileSync(TEMPLATE, "utf8");
        const generated = readFileSync(GENERATED, "utf8");
        const capture = markedBash(template);
        expect(markedBash(generated)).toBe(capture);

        const fx = fixture();
        const result = runBlock(fx, capture);
        expect(result.status, result.stderr).toBe(0);
        const output = values(result.stdout);
        const restoreFile = output["RESTORE_FILE"]!;
        const restoreTemp = output["RESTORE_TEMP"]!;
        expect(restoreTemp).toBe(`${restoreFile}.partial`);
        expect(existsSync(restoreTemp)).toBe(false);
        expect(readFileSync(restoreFile, "utf8")).toContain(
            `## Original Plan State\n${PLAN_BODY}`,
        );
        expect(readFileSync(fx.plan, "utf8")).toBe(PLAN_BODY);
    });

    test("termination before the production rename leaves no visible restore snapshot", () => {
        const capture = markedBash(readFileSync(TEMPLATE, "utf8"));
        const rename = 'mv -- "$restore_temp" "$restore_file"';
        expect(capture.split(rename)).toHaveLength(2);
        const interrupted = capture.replace(rename, "kill -TERM $$");
        expect(interrupted).not.toBe(capture);

        const fx = fixture();
        const stopped = runBlock(fx, interrupted);
        expect(stopped.status).not.toBe(0);
        const output = values(stopped.stdout);
        const restoreFile = output["RESTORE_FILE"]!;
        const restoreTemp = output["RESTORE_TEMP"]!;
        expect(existsSync(restoreFile)).toBe(false);
        expect(readFileSync(restoreTemp, "utf8")).toContain(
            `## Original Plan State\n${PLAN_BODY}`,
        );

        rmSync(restoreTemp);
        const recovered = runBlock(fx, capture);
        expect(recovered.status, recovered.stderr).toBe(0);
        const recoveredFile = values(recovered.stdout)["RESTORE_FILE"]!;
        expect(readFileSync(recoveredFile, "utf8")).toContain(
            `## Original Plan State\n${PLAN_BODY}`,
        );
    });
    test("a failed production rename leaves only the complete partial snapshot", () => {
        const capture = markedBash(readFileSync(TEMPLATE, "utf8"));
        const fx = fixture();
        const failure = failingMv(fx);
        const result = runBlock(fx, capture, failure.env);
        const output = values(result.stdout);
        const restoreFile = output["RESTORE_FILE"]!;
        const restoreTemp = output["RESTORE_TEMP"]!;

        expect(readFileSync(failure.trace, "utf8")).toBe(`--\n${restoreTemp}\n${restoreFile}\n`);
        expect(result.status).not.toBe(0);
        expect(result.stdout).toContain("AUTOPLAN_RESTORE: PUBLISH_FAILED");
        expect(result.stdout).not.toContain("RESTORE_PUBLISHED=");
        expect(existsSync(restoreFile)).toBe(false);
        expect(readFileSync(restoreTemp, "utf8")).toContain(
            `## Original Plan State\n${PLAN_BODY}`,
        );
    });

});
