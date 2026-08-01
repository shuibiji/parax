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

/** 只认自有属性。宿主表是普通对象,裸取会命中 Object.prototype:`constructor`、
 *  `toString` 之类的名字会绕过下面那道闸,取到一个**函数**当配置用,构建期死在
 *  下游校验器里(报 `value.split is not a function`),而不是"未知宿主"。
 *  同 scripts/gen-skill-docs.ts:106、scripts/question-registry.ts:73 的写法。 */
const isKnownHost = (name: string): boolean => Object.hasOwn(HOST_CONFIG_MAP, name);

/** 按名取宿主配置;未知名直接报错——静默回退会把打错的宿主名悄悄构建成默认产物。 */
export function getHostConfig(name: string): HostConfig {
    if (!isKnownHost(name)) {
        throw new Error(`Unknown host '${name}'. Valid hosts: ${ALL_HOST_NAMES.join(", ")}`);
    }
    return HOST_CONFIG_MAP[name]!;
}

/** 从 CLI 参数解析宿主名(认别名)。 */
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
