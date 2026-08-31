/**
 * @fileoverview 验证全局配置的闭集字段、固定值和损坏保护
 */

import {afterEach, describe, expect, test} from "bun:test";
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

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-config.ts");
const roots: string[] = [];

type CommandResult = {
    exitCode: number;
    stdout: string;
    stderr: string;
    configPath: string;
};

/**
 * 在隔离状态根运行全局配置命令
 * @param initial 初始配置正文或对象
 * @param args 配置命令参数
 * @returns 命令结果和配置路径
 */
function runConfig(
    initial: string | Record<string, unknown> | null,
    args: string[],
): CommandResult {
    const stateRoot = mkdtempSync(join(tmpdir(), "parax-config-schema-"));
    roots.push(stateRoot);
    const configPath = join(stateRoot, "config.json");
    if (initial !== null) {
        mkdirSync(stateRoot, {recursive: true});
        const content = typeof initial === "string"
            ? initial
            : `${JSON.stringify(initial, null, 2)}\n`;
        writeFileSync(configPath, content);
    }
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

describe("global config storage schema", () => {
    test("reads only known string keys with valid values", () => {
        const valid = runConfig({
            explain_level: "terse",
            tui_language: "zh-CN",
            routing_declined: "false",
            workspace_root: "null",
        }, ["list"]);
        expect(valid.exitCode, valid.stderr).toBe(0);
        const listed = JSON.parse(valid.stdout) as Array<{
            key: string;
            value: string;
            source: string;
        }>;
        expect(listed).toContainEqual({
            key: "explain_level",
            value: "terse",
            source: "set",
        });
        expect(listed).toContainEqual({
            key: "workspace_root",
            value: "null",
            source: "set",
        });
    });

    test("rejects unknown legacy non-string and invalid stored values", () => {
        const cases: Array<{label: string; initial: Record<string, unknown>}> = [
            {label: "unknown", initial: {unexpected: "value"}},
            {label: "legacy", initial: {ui_language: "zh-CN"}},
            {label: "non-string", initial: {update_check: false}},
            {label: "invalid-enum", initial: {codex_reviews: "sometimes"}},
            {label: "relative-workspace", initial: {workspace_root: "relative/path"}},
        ];
        const accepted: string[] = [];
        for (const item of cases) {
            const result = runConfig(item.initial, ["get", "explain_level"]);
            if (result.exitCode === 0) {
                accepted.push(item.label);
            }
            expect(readFileSync(result.configPath, "utf8")).toBe(
                `${JSON.stringify(item.initial, null, 2)}\n`,
            );
        }
        expect(accepted).toEqual([]);
    });

    test("does not overwrite malformed stored JSON during a set", () => {
        const result = runConfig("{broken\n", ["set", "explain_level", "terse"]);
        expect(result.exitCode).not.toBe(0);
        expect(readFileSync(result.configPath, "utf8")).toBe("{broken\n");
    });

    test("accepts only an absolute workspace path or the null sentinel", () => {
        const relative = runConfig(null, ["set", "workspace_root", "relative/path"]);
        expect(relative.exitCode).not.toBe(0);
        expect(existsSync(relative.configPath)).toBe(false);

        const absolute = runConfig(null, ["set", "workspace_root", "/srv/workspaces"]);
        expect(absolute.exitCode, absolute.stderr).toBe(0);
        expect(JSON.parse(readFileSync(absolute.configPath, "utf8"))).toEqual({
            workspace_root: "/srv/workspaces",
        });
    });
});
