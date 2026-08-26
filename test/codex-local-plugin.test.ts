/*
 * Tier: gate. Cost: free. Method: isolated real Codex plugin CLI and production lifecycle subprocesses.
 */
/**
 * @fileoverview 验证 Codex 本地插件的状态恢复、外来注册保护与精确配置写入
 */

import {describe, expect, test} from "bun:test";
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
    codexPluginPaths,
    listCodexMarketplaces,
    listInstalledCodexPlugins,
    removeCodexPlugin,
    setCodexPluginEnabled,
    syncCodexPlugin,
    type CodexPluginIdentity,
} from "../lib/codex-plugin.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const UNINSTALL = join(ROOT, "bin", "parax-uninstall.ts");
const PACKAGE_VERSION = (JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
) as {version: string}).version;
const IDENTITY: CodexPluginIdentity = {
    name: "parax",
    marketplace: "parax-local",
    version: PACKAGE_VERSION,
};

type Result = {exitCode: number; stdout: string; stderr: string};

/**
 * 在隔离环境运行命令
 * @param command 命令及参数
 * @param cwd 工作目录
 * @param env 隔离环境
 * @returns 子进程结果
 */
function run(command: string[], cwd: string, env: LifecycleEnvironment): Result {
    const child = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

/**
 * 创建隔离的插件生命周期环境
 * @param prefix 临时目录前缀
 * @returns 临时根目录和环境
 */
function sandbox(prefix: string): {root: string; env: LifecycleEnvironment} {
    const root = mkdtempSync(join(tmpdir(), prefix));
    const env = lifecycleEnvironment(root, {
        HOME: join(root, "home"),
        PARAX_STATE_ROOT: join(root, "parax-state"),
    });
    mkdirSync(env.HOME, {recursive: true});
    return {root, env};
}

/**
 * 合并插件辅助函数使用的完整进程环境
 * @param env 生命周期隔离环境
 * @returns 带系统 PATH 的隔离环境
 */
function pluginEnvironment(env: LifecycleEnvironment): NodeJS.ProcessEnv {
    return {...process.env, ...env};
}

/**
 * 写入 Codex 可注册的本地市场和插件
 * @param marketplaceRoot 市场根目录
 * @param pluginDirectory 插件目录名
 */
function writeMarketplace(marketplaceRoot: string, pluginDirectory: string): void {
    const pluginRoot = join(marketplaceRoot, "plugins", pluginDirectory);
    mkdirSync(join(marketplaceRoot, ".agents", "plugins"), {recursive: true});
    mkdirSync(join(pluginRoot, ".codex-plugin"), {recursive: true});
    mkdirSync(join(pluginRoot, "skills", "plan"), {recursive: true});
    writeFileSync(join(pluginRoot, ".codex-plugin", "plugin.json"), JSON.stringify({
        name: IDENTITY.name,
        version: IDENTITY.version,
        skills: "./skills/",
    }, null, 2) + "\n");
    writeFileSync(join(pluginRoot, "skills", "plan", "SKILL.md"), "---\nname: plan\n---\n");
    writeFileSync(
        join(marketplaceRoot, ".agents", "plugins", "marketplace.json"),
        JSON.stringify({
            name: IDENTITY.marketplace,
            plugins: [{
                name: IDENTITY.name,
                source: {source: "local", path: `./plugins/${pluginDirectory}`},
                policy: {installation: "AVAILABLE", authentication: "ON_INSTALL"},
                category: "Productivity",
            }],
        }, null, 2) + "\n",
    );
}

/**
 * 运行必须成功的 Codex 插件命令
 * @param args Codex 插件参数
 * @param root 工作目录
 * @param env 隔离环境
 */
function codex(args: string[], root: string, env: LifecycleEnvironment): void {
    const result = run(["codex", ...args], root, env);
    expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
}

describe("Codex local plugin lifecycle", () => {
    test("plugin state editing changes only the target value", () => {
        const value = sandbox("parax-codex-plugin-config-");
        try {
            const config = join(value.root, "config.toml");
            const before = [
                "# leading comment",
                "[plugins.\"other@market\"]",
                "enabled = true",
                "",
                "[plugins.\"parax@parax-local\"]",
                "  enabled   =   true # preserve this comment",
                "setting = \"keep\"",
                "",
                "[features]",
                "plugins = true",
                "",
            ].join("\n");
            writeFileSync(config, before);

            setCodexPluginEnabled(config, "parax@parax-local", false);

            expect(readFileSync(config, "utf8")).toBe(before.replace(
                "  enabled   =   true # preserve this comment",
                "  enabled   =   false # preserve this comment",
            ));
        } finally {
            rmSync(value.root, {recursive: true, force: true});
        }
    });

    test("foreign marketplace registration is preserved and blocks synchronization", () => {
        const value = sandbox("parax-codex-plugin-foreign-market-");
        try {
            const foreignMarketplace = join(value.root, "foreign-marketplace");
            writeMarketplace(foreignMarketplace, "parax");
            codex(["plugin", "marketplace", "add", foreignMarketplace, "--json"], value.root, value.env);

            const runtime = join(value.env.HOME, ".codex", "skills", "parax");
            expect(() => syncCodexPlugin(runtime, IDENTITY, ROOT, pluginEnvironment(value.env)))
                .toThrow(/already points outside ParaX/);
            const removal = removeCodexPlugin(runtime, IDENTITY, ROOT, pluginEnvironment(value.env));
            expect(removal).toEqual({
                foreignRegistration: true,
                marketplaceRemoved: false,
                pluginRemoved: false,
            });
            expect(listCodexMarketplaces(ROOT, pluginEnvironment(value.env))
                .some((row) => row.name === IDENTITY.marketplace)).toBe(true);
        } finally {
            rmSync(value.root, {recursive: true, force: true});
        }
    }, 30_000);

    test("foreign plugin registration is preserved and prevents runtime deletion", () => {
        const value = sandbox("parax-codex-plugin-foreign-plugin-");
        try {
            const runtime = join(value.env.HOME, ".codex", "skills", "parax");
            const paths = codexPluginPaths(runtime, IDENTITY, value.env);
            writeMarketplace(paths.marketplaceRoot, "foreign-parax");
            codex([
                "plugin",
                "marketplace",
                "add",
                paths.marketplaceRoot,
                "--json",
            ], value.root, value.env);
            codex(["plugin", "add", "parax@parax-local", "--json"], value.root, value.env);
            writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
                package: "parax-skills",
                version: PACKAGE_VERSION,
                host: "codex",
            }, null, 2) + "\n");

            expect(() => syncCodexPlugin(runtime, IDENTITY, ROOT, pluginEnvironment(value.env)))
                .toThrow(/installed from a foreign source/);
            const removal = removeCodexPlugin(runtime, IDENTITY, ROOT, pluginEnvironment(value.env));
            expect(removal).toEqual({
                foreignRegistration: true,
                marketplaceRemoved: false,
                pluginRemoved: false,
            });

            const uninstalled = run([
                process.execPath,
                UNINSTALL,
                "--force",
                "--keep-state",
            ], ROOT, value.env);
            expect(uninstalled.exitCode).toBe(1);
            expect(`${uninstalled.stdout}\n${uninstalled.stderr}`).toContain("foreign and was preserved");
            expect(existsSync(runtime)).toBe(true);
            expect(listInstalledCodexPlugins(ROOT, pluginEnvironment(value.env))
                .some((row) => row.pluginId === "parax@parax-local")).toBe(true);
            expect(listCodexMarketplaces(ROOT, pluginEnvironment(value.env))
                .some((row) => row.name === IDENTITY.marketplace)).toBe(true);
        } finally {
            rmSync(value.root, {recursive: true, force: true});
        }
    }, 30_000);
});
