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
import {basename, join} from "node:path";

import {
    inspectCodexHooks,
    installCodexHooks,
    removeCodexHooks,
} from "../lib/platform/codex-hooks.ts";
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
    mkdirSync(codexHome);
    runtimeRoot = join(sandbox, ".parax", "runtimes", "codex");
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

type HookGroups = Record<string, {matcher?: string; hooks: {command: string}[]}[]>;

/**
 * 收集指定事件组中的原生命令
 * @param groups 配置中的钩子组
 */
function commands(groups: HookGroups) {
    return Object.values(groups).flat().flatMap(group => group.hooks.map(hook => hook.command));
}

/**
 * 按当前平台给出 Codex 应登记的完整命令
 * @param name 包装器名称
 */
function expectedCommand(name: string): string {
    const path = join(runtimeRoot, "hooks/codex", name);
    return JSON.stringify(process.platform === "win32" ? `${path.replaceAll("\\", "/")}.cmd` : path);
}

describe("Codex Hook lifecycle", () => {
    test("Windows installs one native command set and removes prior extensionless commands", () => {
        const root = "C:\\Para X\\runtime";
        const legacy = JSON.stringify(`${root}\\hooks\\codex\\safety-hook`);
        writeFileSync(join(codexHome, "hooks.json"), JSON.stringify({hooks: {SessionEnd: [{hooks: [{command: legacy}]}]}}));
        expect(installCodexHooks(root, codexHome, [], "win32").removed).toBe(1);
        const installed = commands(hooksConfig().hooks as HookGroups);
        expect(new Set(installed)).toEqual(new Set([
            '"C:/Para X/runtime/hooks/codex/safety-hook.cmd"',
            '"C:/Para X/runtime/hooks/codex/recovery-hook.cmd"',
            '"C:/Para X/runtime/hooks/codex/question-fallback-hook.cmd"',
        ]));
        expect(installCodexHooks(root, codexHome, [], "win32")).toMatchObject({changed: false, removed: 9});
    });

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
            hooks: HookGroups;
        };
        expect(config.description).toBe("user hooks");
        expect(config.hooks.PreToolUse).toHaveLength(2);
        expect(Object.keys(config.hooks)).toHaveLength(8);
        expect(config.hooks.SessionEnd).toHaveLength(2);
        expect(config.hooks.PostToolUse).toMatchObject([{
            matcher: "request_user_input",
            hooks: [{command: expectedCommand("question-fallback-hook")}],
        }]);
        for (const event of ["UserPromptSubmit", "PreModelRequest", "PostModelRequest", "Stop", "Interrupt", "SessionEnd"]) {
            expect(config.hooks[event]?.flatMap(group => group.hooks.map(hook => hook.command)))
                .toContain(expectedCommand("recovery-hook"));
        }
        expect(config.hooks.PreToolUse?.[1]?.matcher).toBe("Bash|apply_patch");
        expect(JSON.stringify(config)).toContain("/opt/user-hook");
        const safety = expectedCommand("safety-hook");
        expect(commands(config.hooks).filter(command => command === safety)).toHaveLength(2);
        expect(inspectCodexHooks(runtimeRoot, codexHome)).toMatchObject({
            owned: 9,
            expected: 9,
            total: 9,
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
import {installCodexHooks} from ${JSON.stringify(join(ROOT, "lib", "platform", "codex-hooks.ts"))};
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
        const config = hooksConfig();
        const safety = expectedCommand("safety-hook");
        expect(commands(config.hooks as HookGroups).filter(command => command === safety)).toHaveLength(2);
        expect(config).toHaveProperty("description", "user hooks");
        expect(inspectCodexHooks(runtimeRoot, codexHome)).toMatchObject({
            owned: 9,
            expected: 9,
            total: 9,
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
        expect(removed).toMatchObject({changed: true, removed: 9, fileRemoved: false});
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

    test("migrates old commands and preserves adjacent commands and unrelated events", () => {
        const old = join(sandbox, "previous");
        installCodexHooks(old, codexHome);
        const config = hooksConfig() as unknown as HookFixture;
        const foreign = {type: "command", command: "/opt/user/recovery-hook"};
        config.hooks.SessionEnd[1]!.hooks.push(foreign);
        Object.assign(config.hooks, {SessionStart: []});
        writeFileSync(join(codexHome, "hooks.json"), JSON.stringify(config));
        expect(installCodexHooks(runtimeRoot, codexHome, [old]).removed).toBe(9);
        expect(inspectCodexHooks(runtimeRoot, codexHome, [old])).toMatchObject({owned: 9, expected: 9});
        expect(removeCodexHooks([runtimeRoot], codexHome).removed).toBe(9);
        expect(hooksConfig()).toEqual({hooks: {SessionEnd: [{hooks: [foreign]}], SessionStart: []}});
    });

    test("counts both layouts, replaces mixed registrations and removes legacy commands directly", () => {
        const path = join(codexHome, "hooks.json");
        installCodexHooks(runtimeRoot, codexHome);
        const current = readFileSync(path, "utf8");
        const previous = JSON.parse(current) as {hooks: HookGroups};
        for (const group of Object.values(previous.hooks).flat()) {
            for (const hook of group.hooks) {
                const name = basename(JSON.parse(hook.command), ".cmd");
                hook.command = JSON.stringify(join(runtimeRoot, "hosts/codex/hooks", name));
            }
        }
        writeFileSync(path, JSON.stringify(previous));
        expect(inspectCodexHooks(runtimeRoot, codexHome)).toMatchObject({owned: 9, expected: 0, total: 9});
        expect(removeCodexHooks([runtimeRoot], codexHome)).toMatchObject({removed: 9, fileRemoved: true});

        const mixed = JSON.parse(current);
        for (const [event, groups] of Object.entries(previous.hooks)) {
            mixed.hooks[event].push(...groups);
        }
        writeFileSync(path, JSON.stringify(mixed));
        expect(inspectCodexHooks(runtimeRoot, codexHome)).toMatchObject({owned: 18, expected: 9, total: 9});
        expect(installCodexHooks(runtimeRoot, codexHome).removed).toBe(18);
        expect(readFileSync(path, "utf8")).toBe(current);
    });

    test("removes a ParaX-only hooks file", () => {
        installCodexHooks(runtimeRoot, codexHome);
        expect(existsSync(join(codexHome, "hooks.json"))).toBe(true);

        expect(removeCodexHooks([runtimeRoot], codexHome))
            .toMatchObject({changed: true, removed: 9, fileRemoved: true});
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
        for (const mutate of mutations) {
            writeFileSync(join(codexHome, "hooks.json"), "{}\n");
            installCodexHooks(runtimeRoot, codexHome);
            const config = hooksConfig() as unknown as HookFixture;
            mutate(config);
            writeFileSync(
                join(codexHome, "hooks.json"),
                `${JSON.stringify(config, null, 2)}\n`,
            );
            const inspection = inspectCodexHooks(runtimeRoot, codexHome);
            expect(inspection).toMatchObject({owned: 9, expected: 8, total: 9});
        }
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
