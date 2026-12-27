/**
 * @fileoverview 验证旧版 Codex 本地插件的卸载与外来注册保护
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
import {delimiter, join, relative} from "node:path";

import {
    codexPluginPaths,
    legacyCodexPluginIdentity,
    listCodexMarketplaces,
    listInstalledCodexPlugins,
    marketplaceMatches,
    pluginMatches,
    removeCodexPlugin,
    type CodexPluginIdentity,
} from "../lib/platform/codex-plugin.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const UNINSTALL = join(ROOT, "bin", "parax-uninstall.ts");
const PATH_WITHOUT_CODEX = (process.env.PATH ?? "").split(delimiter)
    .filter(dir => dir && !Bun.which("codex", {PATH: dir})).join(delimiter);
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
        env: {PATH: process.env.PATH, ...env},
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

describe("legacy Codex local plugin lifecycle", () => {
    test("uses the supplied version for the legacy local plugin", () => {
        expect(legacyCodexPluginIdentity("2.3.4")).toEqual({...IDENTITY, version: "2.3.4"});
    });

    test("rejects unsafe identities and noncanonical registry paths", () => {
        const value = sandbox("parax-codex-plugin-paths-");
        try {
            const runtime = join(value.root, "runtime");
            expect(() => codexPluginPaths(runtime, {...IDENTITY, name: "../parax"}, value.env))
                .toThrow("plugin name");
            expect(() => codexPluginPaths(runtime, {...IDENTITY, marketplace: "../market"}, value.env))
                .toThrow("marketplace name");
            expect(() => listInstalledCodexPlugins(value.root, value.env, "../bad"))
                .toThrow("invalid Codex marketplace name '../bad'");
            expect(() => codexPluginPaths(runtime, {...IDENTITY, version: "../1.0.0"}, value.env))
                .toThrow("plugin version");

            const paths = codexPluginPaths(runtime, IDENTITY, value.env);
            const marketplaceAlias = relative(process.cwd(), paths.marketplaceRoot);
            expect(marketplaceAlias).not.toBe(paths.marketplaceRoot);
            expect(marketplaceMatches({
                name: IDENTITY.marketplace,
                root: marketplaceAlias,
                marketplaceSource: {sourceType: "local", source: marketplaceAlias},
            }, paths, IDENTITY)).toBe(false);

            const sourceAlias = relative(process.cwd(), paths.sourceRoot);
            expect(pluginMatches({
                pluginId: "parax@parax-local",
                name: "parax",
                marketplaceName: "parax-local",
                version: IDENTITY.version,
                installed: true,
                enabled: true,
                source: {source: "local", path: sourceAlias},
                marketplaceSource: {sourceType: "local", source: marketplaceAlias},
            }, paths, IDENTITY)).toBe(false);
        } finally {
            rmSync(value.root, {recursive: true, force: true});
        }
    });

    test("lists plugins only in the requested marketplace for lookup and removal", () => {
        const {root, env} = sandbox("parax-codex-plugin-scope-");
        try {
            env.PATH = root;
            writeFileSync(join(root, "codex"), `#!/bin/sh
case "$*" in
  "plugin list --marketplace parax-local --json") printf '%s\\n' '{"installed":[{"pluginId":"parax@parax-local"}]}' ;;
  "plugin marketplace list --json") printf '%s\\n' '{"marketplaces":[]}' ;;
  *) exit 1 ;;
esac
`, {mode: 0o755});
            expect(listInstalledCodexPlugins(root, env, IDENTITY.marketplace))
                .toEqual([{pluginId: "parax@parax-local"}]);
            const removal = removeCodexPlugin(join(root, "runtime"), IDENTITY, root, env);
            expect(removal.foreignRegistration).toBe(true);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("foreign marketplace registration is preserved during removal", () => {
        const value = sandbox("parax-codex-plugin-foreign-market-");
        try {
            const foreignMarketplace = join(value.root, "foreign-marketplace");
            writeMarketplace(foreignMarketplace, "parax");
            codex(["plugin", "marketplace", "add", foreignMarketplace, "--json"], value.root, value.env);

            const runtime = join(value.env.HOME, ".codex", "skills", "parax");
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

    test("explicit setup without Codex preserves the registered legacy marketplace", () => {
        const {root, env} = sandbox("parax-codex-missing-cli-");
        try {
            const runtime = join(env.HOME, ".codex", "skills", "parax");
            const paths = codexPluginPaths(runtime, IDENTITY, env);
            writeMarketplace(paths.marketplaceRoot, "parax");
            codex(["plugin", "marketplace", "add", paths.marketplaceRoot, "--json"], root, env);
            codex(["plugin", "add", "parax@parax-local", "--json"], root, env);
            writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
                package: "parax-skills", version: PACKAGE_VERSION, host: "codex",
                installation: {method: "release", baseUrl: "https://example.test/releases"},
            }));
            const setup = run([process.execPath, join(ROOT, "setup.ts"), "--host", "codex", "--quiet"], root, {...env, PATH: PATH_WITHOUT_CODEX});
            expect(setup.exitCode, setup.stderr).toBe(0);
            expect(setup.stdout).toContain("integration installed; host CLI not detected");
            expect(existsSync(join(env.CODEX_HOME, "skills", "parax-plan", "SKILL.md"))).toBe(true);
            expect(existsSync(join(paths.sourceRoot, ".codex-plugin", "plugin.json"))).toBe(true);
            expect(setup.stderr).toContain(`Preserved legacy Codex runtime at ${runtime}`);
            expect(setup.stderr).toContain("parax setup --repair");
            expect(listInstalledCodexPlugins(root, pluginEnvironment(env), IDENTITY.marketplace)
                .some(row => pluginMatches(row, paths, IDENTITY))).toBe(true);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    }, 30_000);

    test("repair without Codex migrates an owned legacy runtime with no marketplace", () => {
        const {root, env} = sandbox("parax-codex-no-market-");
        try {
            const runtime = join(env.HOME, ".codex", "skills", "parax");
            mkdirSync(runtime, {recursive: true});
            writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
                package: "parax-skills", version: PACKAGE_VERSION, host: "codex",
                installation: {method: "release", baseUrl: "https://example.test/releases"},
            }));
            const result = run([process.execPath, join(ROOT, "setup.ts"), "--repair", "--quiet"], root,
                {...env, PATH: PATH_WITHOUT_CODEX});
            expect(result.exitCode, result.stderr).toBe(0);
            expect(existsSync(join(env.HOME, ".parax", "runtimes", "codex", ".parax-owned.json"))).toBe(true);
            expect(existsSync(runtime)).toBe(false);
        } finally {
            rmSync(root, {recursive: true, force: true});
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
                installation: {method: "release", baseUrl: "https://example.test/releases"},
            }, null, 2) + "\n");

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
            expect(listInstalledCodexPlugins(ROOT, pluginEnvironment(value.env), IDENTITY.marketplace)
                .some((row) => row.pluginId === "parax@parax-local")).toBe(true);
            expect(listCodexMarketplaces(ROOT, pluginEnvironment(value.env))
                .some((row) => row.name === IDENTITY.marketplace)).toBe(true);
        } finally {
            rmSync(value.root, {recursive: true, force: true});
        }
    }, 30_000);
});
