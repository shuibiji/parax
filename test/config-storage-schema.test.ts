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
            codex_reviews: "disabled",
            routing_declined: "false",
        }), ["list"]);
        expect(valid.exitCode, valid.stderr).toBe(0);
        const listed = JSON.parse(valid.stdout) as Array<{
            key: string;
            value: string;
            source: string;
        }>;
        expect(listed).toContainEqual({
            key: "codex_reviews",
            value: "disabled",
            source: "set",
        });
    });

    test.each(["true", "false"])("ignores unknown stored keys until a save (old setting %s)", (value) => {
        const initial = JSON.stringify({
            unexpected: 42, workspace_root: "/old", tui_language: "auto", ui_language: "zh-CN",
            cross_project_learnings: value, explain_level: "terse", auto_upgrade: value, ship_tests: value,
            question_tuning: value, codex_reviews: "disabled",
        });
        const root = storeConfig(initial);
        const get = runConfig(root, ["get", "codex_reviews"]);
        expect(get.exitCode, get.stderr).toBe(0);
        expect(get.stderr).toBe("");
        expect(get.stdout).toBe("disabled");
        const list = runConfig(root, ["list"]);
        expect(list.exitCode, list.stderr).toBe(0);
        expect(list.stderr).toBe("");
        expect(JSON.parse(list.stdout).filter((row: {source: string}) => row.source === "set")).toEqual([
            {key: "codex_reviews", value: "disabled", source: "set"},
        ]);
        expect(readFileSync(list.configPath, "utf8")).toBe(initial);

        const saved = runConfig(root, ["set", "update_check", "false"]);
        expect(saved.exitCode, saved.stderr).toBe(0);
        expect(JSON.parse(readFileSync(saved.configPath, "utf8"))).toEqual({codex_reviews: "disabled", update_check: "false"});
    });

    test("reset saves only remaining known keys", () => {
        const root = storeConfig({unexpected: "value", question_tuning: "true", update_check: "false", codex_reviews: "disabled"});
        const result = runConfig(root, ["reset", "update_check"]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(JSON.parse(readFileSync(result.configPath, "utf8"))).toEqual({codex_reviews: "disabled"});
    });

    test.each([
        ['{"update_check":false}', 'stored value for "update_check" must be a string'],
        ['{"codex_reviews":"sometimes"}', 'illegal value "sometimes"'],
        ["{broken\n", "not valid JSON"],
        ["[]", "must contain one JSON object"],
    ])("rejects invalid storage without overwriting it: %s", (initial, message) => {
        const root = storeConfig(initial);
        for (const args of [["get", "codex_reviews"], ["set", "codex_reviews", "disabled"]]) {
            const result = runConfig(root, args);
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr).toContain(message);
            expect(readFileSync(result.configPath, "utf8")).toBe(initial);
        }
    });

    test.each([
        ["unexpected", "old"], ["explain_level", "terse"], ["auto_upgrade", "true"], ["ship_tests", "false"],
        ["question_tuning", "true"],
    ])("rejects unknown CLI key %s even when it exists on disk", (key, value) => {
        const initial = JSON.stringify({[key]: value, codex_reviews: "disabled"});
        const root = storeConfig(initial);
        for (const args of [["get", key], ["is-set", key], ["set", key, value], ["reset", key]]) {
            const result = runConfig(root, args);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain(`unknown key "${key}"`);
            expect(readFileSync(result.configPath, "utf8")).toBe(initial);
        }
    });
});
