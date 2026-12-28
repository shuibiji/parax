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
const HOST_CONFIG_MAP: Record<string, HostConfig> = Object.fromEntries(
    ALL_HOST_CONFIGS.map((config) => [config.name, config]),
);

// 全部已登记宿主名称
export const ALL_HOST_NAMES: string[] = ALL_HOST_CONFIGS.map((config) => config.name);

/**
 * 按名称读取宿主配置
 * @param name 宿主名称
 * @returns 对应的宿主配置
 */
export function getHostConfig(name: string): HostConfig {
    if (!Object.hasOwn(HOST_CONFIG_MAP, name)) {
        throw new Error(`Unknown host '${name}'. Valid hosts: ${ALL_HOST_NAMES.join(", ")}`);
    }
    return HOST_CONFIG_MAP[name]!;
}
