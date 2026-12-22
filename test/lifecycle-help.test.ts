/**
 * @fileoverview 公共生命周期命令的帮助必须只读并以成功状态退出
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    lstatSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    readlinkSync,
    rmSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax.ts");
const SETUP_TS = join(ROOT, "setup.ts");

type Result = {exitCode: number; stdout: string; stderr: string};
let sandbox = UNINITIALIZED_DIR;
let env: LifecycleEnvironment;
let before: string[] = [];

/**
 * 记录隔离目录的文件形状与内容
 * @param root 隔离根目录
 * @returns 目录快照
 */
function snapshot(root: string): string[] {
    const rows: string[] = [];
    /**
     * 递归记录目录条目
     * @param path 当前绝对路径
     * @param relative 当前相对路径
     */
    const visit = (path: string, relative: string): void => {
        const stat = lstatSync(path);
        if (stat.isSymbolicLink()) {
            rows.push(`link ${relative} -> ${readlinkSync(path)}`);
            return;
        }
        if (stat.isDirectory()) {
            rows.push(`dir ${relative}`);
            for (const entry of readdirSync(path).sort()) {
                visit(join(path, entry), relative ? join(relative, entry) : entry);
            }
            return;
        }
        rows.push(`file ${relative}\n${readFileSync(path, "utf8")}`);
    };
    visit(root, "");
    return rows;
}

/**
 * 在隔离环境运行公共命令
 * @param command 命令及参数
 * @returns 命令结果
 */
function run(command: string[]): Result {
    const result = Bun.spawnSync(command, {
        cwd: sandbox,
        env: {...process.env, ...env},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-lifecycle-help-"));
    env = lifecycleEnvironment(sandbox);
    before = snapshot(sandbox);
});

afterAll(() => {
    try {
        expect(snapshot(sandbox)).toEqual(before);
    } finally {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

describe("public lifecycle help", () => {
    test.each([
        [[process.execPath, CLI, "--help"], "Usage: parax"],
        [[process.execPath, CLI, "setup", "--help"], "Usage: parax setup"],
        [[process.execPath, CLI, "config", "--help"], "Usage: parax config"],
        [[process.execPath, CLI, "setup", "--help"], "claude|codex|agy|both|all|auto"],
        [[process.execPath, CLI, "recovery", "--help"], "cancel <session-id> [--host claude|codex|agy]"],
        [[process.execPath, CLI, "uninstall", "--help"], "--host agy"],
        [[process.execPath, CLI, "doctor", "--help"], "Usage: parax doctor"],
        [[process.execPath, CLI, "upgrade", "--help"], "Usage: parax upgrade"],
        [[process.execPath, CLI, "uninstall", "--help"], "Usage: parax uninstall"],
    ] as const)("%s exits successfully without writing lifecycle state", (command, expected) => {
        const result = run([...command]);
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
        expect(result.stdout).toContain(expected);
    });

    test("top-level and config help list reset without changing state", () => {
        const topLevel = run([process.execPath, CLI, "--help"]);
        const config = run([process.execPath, CLI, "config", "--help"]);
        expect(topLevel.stdout).toContain("reset <key>");
        expect(config.stdout).toContain("parax config reset <key>");
    });

    test.each(["--version", "-v"])("prints the running package version for %s", (flag) => {
        const result = run([process.execPath, CLI, flag]);
        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim()).toBe(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version);
    });

    test("source help precedes source resolution", () => {
        const result = Bun.spawnSync([process.execPath, SETUP_TS, "--help"], {env: {...env, PARAX_INSTALL_METHOD: "invalid"}});
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toContain("Usage: parax setup");
    });

    test.each(["--default", "--custom", "--with", "--with=browser"])("rejects retired setup flag %s before writing", (flag) => {
        const result = run([process.execPath, CLI, "setup", flag]);
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toContain(`unknown argument '${flag}'`);
    });

    test("unknown top-level commands and setup flags still fail", () => {
        expect(run([process.execPath, CLI, "unknown"]).exitCode).toBe(2);
        expect(run([process.execPath, SETUP_TS, "--unknown"]).exitCode).toBe(2);
    });
});
