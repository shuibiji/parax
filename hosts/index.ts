/**
 * @fileoverview 宿主配置登记处。
 *
 * 引入全部宿主配置并派生 Host 联合类型。加新宿主:建 hosts/<名>.ts,
 * 在这里 import 并加进 ALL_HOST_CONFIGS——机器不用改,填表即生效。
 */
import type {HostConfig} from "../scripts/host-config.ts";
import claude from "./claude.ts";
import codex from "./codex.ts";

/** 全部已登记的宿主配置。加新宿主往这里加。 */
export const ALL_HOST_CONFIGS: HostConfig[] = [claude, codex];

/** 宿主名 → 配置。 */
export const HOST_CONFIG_MAP: Record<string, HostConfig> = Object.fromEntries(
    ALL_HOST_CONFIGS.map((c) => [c.name, c]),
);

/** 全部宿主名(CLI 参数校验等用)。 */
export const ALL_HOST_NAMES: string[] = ALL_HOST_CONFIGS.map((c) => c.name);

/** 按名取宿主配置;未知名直接报错——静默回退会把打错的宿主名悄悄构建成默认产物。 */
export function getHostConfig(name: string): HostConfig {
    const config = HOST_CONFIG_MAP[name];
    if (!config) {
        throw new Error(`Unknown host '${name}'. Valid hosts: ${ALL_HOST_NAMES.join(", ")}`);
    }
    return config;
}

/** 从 CLI 参数解析宿主名(认别名)。 */
export function resolveHostArg(arg: string): string {
    if (HOST_CONFIG_MAP[arg]) {
        return arg;
    }
    for (const config of ALL_HOST_CONFIGS) {
        if (config.cliAliases?.includes(arg)) {
            return config.name;
        }
    }
    throw new Error(`Unknown host '${arg}'. Valid hosts: ${ALL_HOST_NAMES.join(", ")}`);
}
