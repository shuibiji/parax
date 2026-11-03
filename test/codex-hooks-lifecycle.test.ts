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

const ROOT = join(import.meta.dir, "..");
let sandbox = UNINITIALIZED_DIR;
let codexHome = UNINITIALIZED_DIR;
let runtimeRoot = UNINITIALIZED_DIR;

/**
 * Codex Hook 结构变异夹具
 */
interface HookFixture {
    hooks: {
        PreToolUse: Array<{
            matcher: string;
            hooks: Array<Record<string, unknown>>;
            [key: string]: unknown;
        }>;
        SessionEnd: Array<{
            hooks: Array<Record<string, unknown>>;
            [key: string]: unknown;
        }>;
    };
}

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
                }, ...["Bash", "apply_patch"].map((matcher) => ({
                    matcher,
                    hooks: [{type: "command", command: JSON.stringify(join(runtimeRoot, "hosts/codex/hooks/safety-hook"))}],
                }))],
                SessionEnd: [{hooks: [{
                    type: "command", command: JSON.stringify(join(runtimeRoot, "hosts/codex/hooks/safety-hook")),
                }]}],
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
        expect(config.hooks?.PreToolUse).toHaveLength(2);
        expect(config.hooks?.SessionEnd).toHaveLength(1);
        expect(config.hooks?.PreToolUse?.[1]?.matcher).toBe("Bash|apply_patch");
        expect(JSON.stringify(config)).toContain("/opt/user-hook");
        expect(JSON.stringify(config).match(/hosts\/codex\/hooks\/safety-hook/g))
            .toHaveLength(2);
        expect(inspectCodexHooks(runtimeRoot, codexHome)).toMatchObject({
            owned: 2,
            expected: 2,
        });
    });

    test("serializes concurrent installation into one exact ParaX hook set", async () => {
        mkdirSync(codexHome, {recursive: true});
        writeFileSync(join(codexHome, "hooks.json"), `${JSON.stringify({
            description: "user hooks",
            hooks: {
                PreToolUse: [{
                    matcher: "mcp__docs__search",
                    hooks: [{type: "command", command: "/opt/user-hook"}],
                }],
            },
        }, null, 2)}\n`);
        const runner = join(sandbox, "install-codex-hooks.ts");
        writeFileSync(runner, `
import {installCodexHooks} from ${JSON.stringify(join(ROOT, "lib", "codex-hooks.ts"))};
installCodexHooks(process.argv[2], process.argv[3]);
`);
        const children = [0, 1].map(() => Bun.spawn([
            process.execPath,
            runner,
            runtimeRoot,
            codexHome,
        ], {
            cwd: sandbox,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
        }));
        const results = await Promise.all(children.map(async (child) => ({
            exitCode: await child.exited,
            stderr: await new Response(child.stderr).text(),
        })));
        expect(
            results.map((result) => result.exitCode),
            results.map((result) => result.stderr).join("\n"),
        ).toEqual([0, 0]);
        const content = readFileSync(join(codexHome, "hooks.json"), "utf8");
        expect(content.match(/hosts\/codex\/hooks\/safety-hook/g)).toHaveLength(2);
        expect(JSON.parse(content)).toHaveProperty("description", "user hooks");
        expect(inspectCodexHooks(runtimeRoot, codexHome)).toMatchObject({
            owned: 2,
            expected: 2,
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
        expect(removed).toMatchObject({changed: true, removed: 2, fileRemoved: false});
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
            .toMatchObject({changed: true, removed: 2, fileRemoved: true});
        expect(existsSync(join(codexHome, "hooks.json"))).toBe(false);
    });

    test("does not count structurally invalid ParaX entries as expected", () => {
        const mutations: Array<(config: HookFixture) => void> = [
            (config) => {
                config.hooks.PreToolUse[0]!.hooks[0]!.type = "prompt";
            },
            (config) => {
                config.hooks.PreToolUse[0]!.hooks[0]!.timeout = 11;
            },
            (config) => {
                config.hooks.PreToolUse[0]!.hooks[0]!.statusMessage = "Other status";
            },
            (config) => {
                config.hooks.PreToolUse[0]!.hooks[0]!.unexpected = true;
            },
            (config) => {
                config.hooks.PreToolUse[0]!.unexpected = true;
            },
            (config) => {
                config.hooks.PreToolUse[0]!.hooks.push({
                    type: "command",
                    command: "/opt/user-hook",
                });
            },
            (config) => {
                config.hooks.SessionEnd[0]!.matcher = "Bash";
            },
            (config) => {
                config.hooks.PreToolUse[0]!.matcher = "Bash";
            },
        ];
        const accepted: number[] = [];
        for (const [index, mutate] of mutations.entries()) {
            writeFileSync(join(codexHome, "hooks.json"), "{}\n");
            installCodexHooks(runtimeRoot, codexHome);
            const config = hooksConfig() as unknown as HookFixture;
            mutate(config);
            writeFileSync(
                join(codexHome, "hooks.json"),
                `${JSON.stringify(config, null, 2)}\n`,
            );
            const inspection = inspectCodexHooks(runtimeRoot, codexHome);
            if (inspection.owned === 2 && inspection.expected === 2) {
                accepted.push(index);
            }
        }
        expect(accepted).toEqual([]);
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
