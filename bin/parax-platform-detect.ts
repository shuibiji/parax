#!/usr/bin/env bun
/**
 * @fileoverview 探测本机编码宿主版本和 ParaX 安装状态
 */

import {spawnSync} from "node:child_process";
import {existsSync, lstatSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {ALL_HOST_CONFIGS} from "../hosts";
import {codexSkillsRoot, hostConfigRoot} from "../lib/platform/skill-routing-files.ts";
import {agyPluginRoot, isOwnedRuntime, isOwnedRuntimeRoot} from "../lib/platform/ownership.ts";
import {validateAllConfigs, type HostConfig} from "../scripts/host-config.ts";
import {generatedSkillName} from "../scripts/host-docs.ts";

/**
 * 读取宿主命令行版本
 * @param cmd 宿主命令
 * @returns 首行版本信息或空值
 */
function cliVersion(cmd: string): string | null {
    if (!Bun.which(cmd)) {
        return null;
    }
    const version = spawnSync(cmd, ["--version"], {encoding: "utf8", timeout: 5000});
    const line = (version.stdout || "").split("\n")[0]?.trim();
    return line || "unknown";
}

/**
 * 计算宿主的 Skill 安装目录
 * @param host 宿主配置
 * @returns Skill 安装目录
 */
function skillPath(host: HostConfig): string {
    if (host.name === "claude") {
        return join(hostConfigRoot("claude"), "skills");
    }
    if (host.name === "agy") {
        return join(agyPluginRoot(), "skills");
    }
    return codexSkillsRoot();
}

/**
 * 检查宿主是否已经安装 ParaX Skills
 * @param host 宿主配置
 * @param directory 技能发现目录
 * @returns 是否存在有效 ParaX 安装
 */
function paraxInstalled(host: HostConfig, directory: string): boolean {
    if (host.name === "claude") {
        const manifest = join(directory, "parax", ".claude-plugin", "plugin.json");
        try {
            return lstatSync(manifest).isFile() && JSON.parse(readFileSync(manifest, "utf8"))?.name === "parax";
        } catch {
            return false;
        }
    }
    return isOwnedRuntime(host)
        && (host.name !== "agy" || isOwnedRuntimeRoot(agyPluginRoot(), "agy"))
        && existsSync(join(directory, generatedSkillName("plan", host), "SKILL.md"));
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
        const installed = paraxInstalled(host, installedPath) ? "INSTALLED" : "NOT INSTALLED";
        console.log(`${column(host.name, 10)}${column(version ?? "unknown", 24)}${column(installedPath, 40)} ${installed}`);
    }
}

if (import.meta.main) {
    main();
}
