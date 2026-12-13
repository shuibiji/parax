/**
 * @fileoverview 登记并按名称解析宿主配置
 */

import type {HostConfig} from "../scripts/host-config.ts";
import claude from "./claude.ts";
import codex from "./codex.ts";
import agy from "./agy.ts";

// 全部已登记宿主配置
export const ALL_HOST_CONFIGS: HostConfig[] = [claude, codex, agy];

// 宿主名称到配置的映射
export const HOST_CONFIG_MAP: Record<string, HostConfig> = Object.fromEntries(
    ALL_HOST_CONFIGS.map((config) => [config.name, config]),
);

// 全部已登记宿主名称
export const ALL_HOST_NAMES: string[] = ALL_HOST_CONFIGS.map((config) => config.name);

/**
 * 判断名称是否为已登记宿主
 * @param name 待检查的宿主名称
 * @returns 名称是否为已登记宿主
 */
function isKnownHost(name: string): boolean {
    return Object.hasOwn(HOST_CONFIG_MAP, name);
}

/**
 * 按名称读取宿主配置
 * @param name 宿主名称
 * @returns 对应的宿主配置
 */
export function getHostConfig(name: string): HostConfig {
    if (!isKnownHost(name)) {
        throw new Error(`Unknown host '${name}'. Valid hosts: ${ALL_HOST_NAMES.join(", ")}`);
    }
    return HOST_CONFIG_MAP[name]!;
}

/**
 * 将命令行参数解析为宿主名称
 * @param arg 宿主名称或别名
 * @returns 已登记宿主名称
 */
export function resolveHostArg(arg: string): string {
    if (isKnownHost(arg)) {
        return arg;
    }
    for (const config of ALL_HOST_CONFIGS) {
        if (config.cliAliases?.includes(arg)) {
            return config.name;
        }
    }
    throw new Error(`Unknown host '${arg}'. Valid hosts: ${ALL_HOST_NAMES.join(", ")}`);
}
