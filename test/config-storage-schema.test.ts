/**
 * @fileoverview 验证全局配置的闭集字段、固定值和损坏保护
 */

import {afterEach, describe, expect, test} from "bun:test";
import {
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
 * 在临时目录保存待测配置
 * @param initial 初始配置正文或对象
 * @returns 隔离状态根
 */
function storeConfig(initial: string | Record<string, unknown>): string {
    const stateRoot = mkdtempSync(join(tmpdir(), "parax-config-schema-"));
    roots.push(stateRoot);
    const content = typeof initial === "string" ? initial : `${JSON.stringify(initial, null, 2)}\n`;
    writeFileSync(join(stateRoot, "config.json"), content);
    return stateRoot;
}

/**
 * 在隔离状态根运行全局配置命令
 * @param stateRoot 配置所在的临时目录
 * @param args 配置命令参数
 * @returns 命令结果和配置路径
 */
function runConfig(stateRoot: string, args: string[]): CommandResult {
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
        configPath: join(stateRoot, "config.json"),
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
        const valid = runConfig(storeConfig({
            explain_level: "terse",
            routing_declined: "false",
        }), ["list"]);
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
    });

    test("rejects unknown legacy non-string and invalid stored values", () => {
        const cases: Array<{label: string; initial: Record<string, unknown>}> = [
            {label: "unknown", initial: {unexpected: "value"}},
            {label: "non-string", initial: {update_check: false}},
            {label: "invalid-enum", initial: {codex_reviews: "sometimes"}},
            {label: "retired-workspace", initial: {workspace_root: "null"}},
        ];
        const accepted: string[] = [];
        for (const item of cases) {
            const result = runConfig(storeConfig(item.initial), ["get", "explain_level"]);
            if (result.exitCode === 0) {
                accepted.push(item.label);
            }
            expect(readFileSync(result.configPath, "utf8")).toBe(
                `${JSON.stringify(item.initial, null, 2)}\n`,
            );
        }
        expect(accepted).toEqual([]);
    });

    test.each([
        ["tui_language", "auto"],
        ["ui_language", "zh-CN"],
        ["cross_project_learnings", "true"],
        ["cross_project_learnings", "false"],
    ])("rejects stored %s=%s until the user removes it", (key, value) => {
        const initial = {explain_level: "terse", [key]: value};
        const root = storeConfig(initial);
        const rejected = runConfig(root, ["get", "explain_level"]);
        expect(rejected.exitCode).not.toBe(0);
        expect(rejected.stderr).toContain(`unknown stored key "${key}"`);
        const defaults = runConfig(root, ["defaults"]);
        expect(defaults.exitCode, defaults.stderr).toBe(0);
        expect(JSON.parse(defaults.stdout).map((row: {key: string}) => row.key)).not.toContain(key);
        const stored = JSON.parse(readFileSync(rejected.configPath, "utf8"));
        expect(stored).toEqual(initial);
        delete stored[key];
        writeFileSync(rejected.configPath, JSON.stringify(stored));

        const saved = runConfig(root, ["set", "update_check", "false"]);
        expect(saved.exitCode, saved.stderr).toBe(0);
        const list = runConfig(root, ["list"]);
        expect(list.exitCode, list.stderr).toBe(0);
        expect(JSON.parse(list.stdout)).toEqual(expect.arrayContaining([
            {key: "explain_level", value: "terse", source: "set"},
            {key: "update_check", value: "false", source: "set"},
        ]));
    });

    test("does not overwrite malformed stored JSON during a set", () => {
        const result = runConfig(storeConfig("{broken\n"), ["set", "explain_level", "terse"]);
        expect(result.exitCode).not.toBe(0);
        expect(readFileSync(result.configPath, "utf8")).toBe("{broken\n");
    });
});
