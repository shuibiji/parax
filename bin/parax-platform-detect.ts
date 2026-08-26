#!/usr/bin/env bun
/**
 * @fileoverview 探测本机编码宿主版本和 ParaX 安装状态
 */

import {spawnSync} from "node:child_process";
import {existsSync, readFileSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";
import {ALL_HOST_CONFIGS} from "../hosts/index.ts";
import {
    codexPluginId,
    codexPluginPaths,
    listCodexMarketplaces,
    listInstalledCodexPlugins,
    marketplaceMatches,
    pluginManifestMatches,
    pluginMatches,
    pluginTreesMatch,
    type CodexPluginIdentity,
} from "../lib/codex-plugin.ts";
import {validateAllConfigs, type HostConfig} from "../scripts/host-config.ts";

// 当前 ParaX 包根目录
const ROOT = join(import.meta.dir, "..");
// 当前 ParaX 包版本
const PACKAGE_VERSION = (JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
) as {version: string}).version;

/**
 * 读取宿主命令行版本
 * @param cmd 宿主命令
 * @returns 首行版本信息或空值
 */
function cliVersion(cmd: string): string | null {
    const which = spawnSync("sh", ["-c", `command -v ${cmd}`], {stdio: "ignore"});
    if (which.status !== 0) {
        return null;
    }
    const version = spawnSync(cmd, ["--version"], {encoding: "utf8", timeout: 5000});
    const line = (version.stdout || "").split("\n")[0]?.trim();
    return line || "unknown";
}

/**
 * 返回 Codex 插件身份
 * @param host Codex 宿主配置
 * @returns 插件身份
 */
function codexPluginIdentity(host: HostConfig): CodexPluginIdentity {
    const plugin = host.install.plugin;
    if (host.name !== "codex" || !plugin) {
        throw new Error(`${host.displayName} does not declare a Codex plugin`);
    }
    return {...plugin, version: PACKAGE_VERSION};
}

/**
 * 计算宿主的 Skill 安装目录
 * @param host 宿主配置
 * @returns Skill 安装目录
 */
function skillPath(host: HostConfig): string {
    if (host.name === "claude") {
        return join(process.env["CLAUDE_CONFIG_DIR"] ?? join(homedir(), ".claude"), "skills");
    }
    const identity = codexPluginIdentity(host);
    return join(
        homedir(),
        host.globalRoot,
        "codex-marketplace",
        "plugins",
        identity.name,
        "skills",
    );
}

/**
 * 检查宿主是否已经安装 ParaX Skills
 * @param host 宿主配置
 * @returns 是否存在有效 ParaX 安装
 */
function paraxInstalled(host: HostConfig): boolean {
    if (host.name === "claude") {
        return existsSync(join(skillPath(host), "parax", ".claude-plugin", "plugin.json"));
    }

    const identity = codexPluginIdentity(host);
    const runtime = join(homedir(), host.globalRoot);
    const paths = codexPluginPaths(runtime, identity);
    try {
        const marketplace = listCodexMarketplaces(ROOT)
            .find((row) => row.name === identity.marketplace);
        const pluginId = codexPluginId(identity);
        const plugin = listInstalledCodexPlugins(ROOT)
            .find((row) => row.pluginId === pluginId);
        return Boolean(
            marketplace
            && marketplaceMatches(marketplace, paths, identity)
            && plugin
            && pluginMatches(plugin, paths, identity)
            && plugin.version === identity.version
            && pluginManifestMatches(
                join(paths.sourceRoot, ".codex-plugin", "plugin.json"),
                identity,
            )
            && pluginManifestMatches(
                join(paths.cacheRoot, ".codex-plugin", "plugin.json"),
                identity,
            )
            && pluginTreesMatch(paths.sourceRoot, paths.cacheRoot),
        );
    } catch {
        return false;
    }
}

/**
 * 将文本填充到固定列宽
 * @param value 原始文本
 * @param width 目标列宽
 * @returns 填充后的文本
 */
function column(value: string, width: number): string {
    return value.padEnd(width);
}

/**
 * 校验宿主配置并输出安装状态表
 */
function main(): void {
    // 展示安装路径前先校验所有宿主配置
    const configErrors = validateAllConfigs(ALL_HOST_CONFIGS);
    if (configErrors.length > 0) {
        for (const error of configErrors) {
            console.error(`host-config: ${error}`);
        }
        process.exit(1);
    }
    console.log(`${column("Agent", 10)}${column("Version", 24)}${column("Skill Path", 40)}parax`);
    console.log(`${column("-----", 10)}${column("-------", 24)}${column("----------", 40)}-----`);

    for (const host of ALL_HOST_CONFIGS) {
        const version = [host.cliCommand, ...(host.cliAliases ?? [])]
            .map(cliVersion)
            .find((candidate) => candidate !== null);
        if (version === undefined) {
            // 跳过没有安装命令行工具的宿主
            continue;
        }
        const installedPath = skillPath(host);
        const installed = paraxInstalled(host) ? "INSTALLED" : "NOT INSTALLED";
        console.log(`${column(host.name, 10)}${column(version ?? "unknown", 24)}${column(installedPath, 40)}${installed}`);
    }
}

if (import.meta.main) {
    main();
}
