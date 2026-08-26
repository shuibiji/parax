// 层级 gate，成本 free，方法为隔离状态目录中的真实 Config CLI 读写
/**
 * @fileoverview 验证 TUI 语言配置键迁移且不丢失已有选择
 */

import {afterEach, describe, expect, test} from "bun:test";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-config.ts");
const roots: string[] = [];

type CommandResult = {exitCode: number; stdout: string; stderr: string};

/**
 * 创建隔离 Config 状态并运行命令
 * @param initial 初始配置对象
 * @param args Config 命令参数
 * @returns 命令结果和状态路径
 */
function runConfig(
    initial: Record<string, string>,
    args: string[],
): CommandResult & {configPath: string; stateRoot: string} {
    const stateRoot = mkdtempSync(join(tmpdir(), "parax-config-language-"));
    roots.push(stateRoot);
    const configPath = join(stateRoot, ".parax", "config.json");
    mkdirSync(join(stateRoot, ".parax"), {recursive: true});
    writeFileSync(configPath, `${JSON.stringify(initial, null, 2)}\n`);
    const child = Bun.spawnSync([process.execPath, CLI, ...args], {
        cwd: ROOT,
        env: {
            ...process.env,
            HOME: stateRoot,
            PARAX_STATE_ROOT: stateRoot,
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        configPath,
        stateRoot,
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("TUI language config migration", () => {
    test("reads the legacy key through the canonical name", () => {
        const result = runConfig({ui_language: "zh-CN"}, ["get", "tui_language"]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toBe("zh-CN");
    });

    test("moves the legacy value on the next Config write", () => {
        const result = runConfig(
            {ui_language: "zh-CN", update_check: "false"},
            ["set", "explain_level", "terse"],
        );
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(readFileSync(result.configPath, "utf8"))).toEqual({
            update_check: "false",
            tui_language: "zh-CN",
            explain_level: "terse",
        });
    });

    test("prefers the canonical value when both keys exist", () => {
        const result = runConfig(
            {ui_language: "zh-CN", tui_language: "en"},
            ["get", "tui_language"],
        );
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toBe("en");
    });

    test("rejects the legacy key as a public command argument", () => {
        const result = runConfig({ui_language: "zh-CN"}, ["get", "ui_language"]);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("unknown key");
    });
});
