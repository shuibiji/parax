/**
 * @fileoverview 验证 Codex Hook 安装重复执行和卸载时的所有权边界
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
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

import {
    inspectCodexHooks,
    installCodexHooks,
    removeCodexHooks,
} from "../lib/codex-hooks.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

let sandbox = UNINITIALIZED_DIR;
let codexHome = UNINITIALIZED_DIR;
let runtimeRoot = UNINITIALIZED_DIR;

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-codex-hooks-lifecycle-"));
    codexHome = join(sandbox, ".codex");
    runtimeRoot = join(codexHome, "parax");
    mkdirSync(runtimeRoot, {recursive: true});
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

/**
 * 读取测试中的 hooks.json
 * @returns Hook 配置对象
 */
function hooksConfig(): Record<string, unknown> {
    return JSON.parse(readFileSync(join(codexHome, "hooks.json"), "utf8")) as Record<string, unknown>;
}

describe("Codex Hook lifecycle", () => {
    test("installs one ParaX hook set and preserves foreign hooks on rerun", () => {
        mkdirSync(codexHome, {recursive: true});
        writeFileSync(join(codexHome, "hooks.json"), JSON.stringify({
            description: "user hooks",
            hooks: {
                PreToolUse: [{
                    matcher: "mcp__docs__search",
                    hooks: [{type: "command", command: "/opt/user-hook"}],
                }],
            },
        }, null, 2) + "\n");

        expect(installCodexHooks(runtimeRoot, codexHome).changed).toBe(true);
        const once = readFileSync(join(codexHome, "hooks.json"), "utf8");
        expect(installCodexHooks(runtimeRoot, codexHome).changed).toBe(false);
        expect(readFileSync(join(codexHome, "hooks.json"), "utf8")).toBe(once);

        const config = hooksConfig() as {
            description?: string;
            hooks?: Record<string, Array<Record<string, unknown>>>;
        };
        expect(config.description).toBe("user hooks");
        expect(config.hooks?.PreToolUse).toHaveLength(3);
        expect(config.hooks?.SessionEnd).toHaveLength(1);
        expect(JSON.stringify(config)).toContain("/opt/user-hook");
        expect(JSON.stringify(config).match(/hosts\/codex\/hooks\/safety-hook/g))
            .toHaveLength(3);
        expect(inspectCodexHooks(runtimeRoot, codexHome)).toMatchObject({
            owned: 3,
            expected: 3,
        });
    });

    test("removes only ParaX entries and keeps the foreign configuration", () => {
        mkdirSync(codexHome, {recursive: true});
        writeFileSync(join(codexHome, "hooks.json"), JSON.stringify({
            description: "user hooks",
            hooks: {
                PreToolUse: [{
                    matcher: "Bash",
                    hooks: [{type: "command", command: "/opt/user-hook"}],
                }],
            },
        }, null, 2) + "\n");
        installCodexHooks(runtimeRoot, codexHome);

        const removed = removeCodexHooks([runtimeRoot], codexHome);
        expect(removed).toMatchObject({changed: true, removed: 3, fileRemoved: false});
        expect(hooksConfig()).toEqual({
            description: "user hooks",
            hooks: {
                PreToolUse: [{
                    matcher: "Bash",
                    hooks: [{type: "command", command: "/opt/user-hook"}],
                }],
            },
        });
    });

    test("removes a ParaX-only hooks file", () => {
        installCodexHooks(runtimeRoot, codexHome);
        expect(existsSync(join(codexHome, "hooks.json"))).toBe(true);

        expect(removeCodexHooks([runtimeRoot], codexHome))
            .toMatchObject({changed: true, removed: 3, fileRemoved: true});
        expect(existsSync(join(codexHome, "hooks.json"))).toBe(false);
    });

    test("refuses to overwrite malformed user Hook configuration", () => {
        mkdirSync(codexHome, {recursive: true});
        const path = join(codexHome, "hooks.json");
        writeFileSync(path, "{broken\n");

        expect(() => installCodexHooks(runtimeRoot, codexHome))
            .toThrow("invalid Codex hooks file");
        expect(readFileSync(path, "utf8")).toBe("{broken\n");
    });
});
