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
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    inspectCodexHooks,
    isOwnedCodexSkill,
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

type HookGroups = Record<string, {matcher?: string; hooks: {type: string; command: string}[]}[]>;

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
    test("rejects a Codex skill link to a sibling with the same prefix", () => {
        const canonical = join(runtimeRoot, "codex-skills");
        const link = join(codexHome, "parax-plan");
        mkdirSync(`${canonical}-other`);
        symlinkSync(`${canonical}-other`, link, "junction");
        expect(isOwnedCodexSkill(link, canonical)).toBe(false);
        const owned = join(codexHome, "parax-review");
        expect(isOwnedCodexSkill(owned, canonical)).toBe(false);
        mkdirSync(join(canonical, "review"), {recursive: true});
        symlinkSync(join(canonical, "review"), owned, "junction");
        expect(isOwnedCodexSkill(owned, canonical)).toBe(true);
        expect(isOwnedCodexSkill(owned, null)).toBe(false);
        expect(isOwnedCodexSkill(canonical, canonical)).toBe(false);
    });

    test("Windows installs one native command set", () => {
        const root = "C:\\Para X\\runtime";
        expect(installCodexHooks(root, codexHome, "win32").changed).toBe(true);
        const installed = commands(hooksConfig().hooks as HookGroups);
        expect(new Set(installed)).toEqual(new Set([
            '"C:/Para X/runtime/hooks/codex/safety-hook.cmd"',
            '"C:/Para X/runtime/hooks/codex/recovery-hook.cmd"',
            '"C:/Para X/runtime/hooks/codex/question-fallback-hook.cmd"',
        ]));
        expect(installCodexHooks(root, codexHome, "win32").changed).toBe(false);
    });

    test("installs one ParaX hook set and preserves foreign hooks on rerun", () => {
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
        expect(config.hooks.PreToolUse?.[0]).toEqual({
            matcher: "mcp__docs__search", hooks: [{type: "command", command: "/opt/user-hook"}],
        });
        const safety = expectedCommand("safety-hook");
        expect(commands(config.hooks).filter(command => command === safety)).toHaveLength(2);
        expect(inspectCodexHooks(runtimeRoot, codexHome)).toMatchObject({
            owned: 9,
            expected: 9,
            total: 9,
        });
    });

    test("serializes concurrent installation into one exact ParaX hook set", async () => {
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
        expect((config.hooks as HookGroups).PreToolUse?.[0]).toEqual({
            matcher: "mcp__docs__search", hooks: [{type: "command", command: "/opt/user-hook"}],
        });
        expect(inspectCodexHooks(runtimeRoot, codexHome)).toMatchObject({
            owned: 9,
            expected: 9,
            total: 9,
        });
    });

    test("removes only ParaX entries and keeps the foreign configuration", () => {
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

        const removed = removeCodexHooks(runtimeRoot, codexHome);
        expect(removed.removed).toBe(9);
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

    test("reinstalls hooks and preserves adjacent commands and unrelated events", () => {
        installCodexHooks(runtimeRoot, codexHome);
        const config = hooksConfig() as unknown as HookFixture;
        const foreign = {type: "command", command: "/opt/user/recovery-hook"};
        config.hooks.SessionEnd[1]!.hooks.push(foreign);
        Object.assign(config.hooks, {SessionStart: []});
        writeFileSync(join(codexHome, "hooks.json"), JSON.stringify(config));
        installCodexHooks(runtimeRoot, codexHome);
        expect(inspectCodexHooks(runtimeRoot, codexHome)).toMatchObject({owned: 9, expected: 9});
        expect(removeCodexHooks(runtimeRoot, codexHome).removed).toBe(9);
        expect(hooksConfig()).toEqual({hooks: {SessionEnd: [{hooks: [foreign]}], SessionStart: []}});
    });

    test("removes a ParaX-only hooks file", () => {
        installCodexHooks(runtimeRoot, codexHome);
        expect(existsSync(join(codexHome, "hooks.json"))).toBe(true);

        expect(removeCodexHooks(runtimeRoot, codexHome).removed).toBe(9);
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
        const path = join(codexHome, "hooks.json");
        writeFileSync(path, "{broken\n");

        expect(() => installCodexHooks(runtimeRoot, codexHome))
            .toThrow("invalid Codex hooks file");
        expect(readFileSync(path, "utf8")).toBe("{broken\n");
    });
});
