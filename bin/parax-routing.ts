#!/usr/bin/env bun
/**
 * @fileoverview 管理全局和项目级 Skill 路由配置
 */
import {resolve} from "node:path";

import {getConfigValue, isConfigValueSet, setConfigValue} from "./parax-config.ts";
import {deriveSlug} from "./parax-slug.ts";
import {
    installRoutingBlock,
    installedRoutingScope,
    projectRoutingDeclined,
    removeRoutingBlock,
    ROUTING_HOSTS,
    ROUTING_SCOPES,
    setProjectRoutingDeclined,
    type RoutingHost,
    type RoutingScope,
} from "../lib/skill-routing.ts";

// 支持的路由配置操作
const ACTIONS = ["status", "install", "decline", "reset", "preset"] as const;
type RoutingAction = (typeof ACTIONS)[number];
// 路由和产物范围预设
const ROUTING_PRESETS = ["local", "shared", "manual"] as const;
type RoutingPreset = (typeof ROUTING_PRESETS)[number];

/**
 * 路由配置命令参数
 */
interface RoutingArgs {
    action: RoutingAction;
    host: RoutingHost;
    scope?: RoutingScope;
    mode?: RoutingPreset;
    projectRoot: string;
    slug: string;
}

// 路由配置命令帮助文本
const USAGE = [
    "Usage: parax routing <status|install|decline|reset|preset> --host <claude|codex> [options]",
    "",
    "  status  [--project <path>] [--slug <slug>]",
    "  install --scope <project|global> [--project <path>] [--slug <slug>]",
    "  decline --scope <project|global> [--slug <slug>]",
    "  reset   --scope <project|global> [--slug <slug>]",
    "  preset  --mode <local|shared|manual> [--project <path>] [--slug <slug>]",
].join("\n");

/**
 * 判断文本是否为支持的宿主
 * @param value 待检查文本
 * @returns 是否为路由宿主
 */
function isRoutingHost(value: string): value is RoutingHost {
    return (ROUTING_HOSTS as readonly string[]).includes(value);
}

/**
 * 判断文本是否为支持的层级
 * @param value 待检查文本
 * @returns 是否为路由层级
 */
function isRoutingScope(value: string): value is RoutingScope {
    return (ROUTING_SCOPES as readonly string[]).includes(value);
}

/**
 * 返回当前命令所在项目的仓库根目录
 * @returns Git 根目录，无法识别时返回当前目录
 */
function defaultProjectRoot(): string {
    const result = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    return result.exitCode === 0
        ? resolve(result.stdout.toString().trim())
        : resolve(process.cwd());
}

/**
 * 解析路由命令参数
 * @param argv 命令行参数
 * @returns 已校验的路由操作参数
 */
export function parseRoutingArgv(argv: readonly string[]): RoutingArgs {
    const [rawAction = "", ...rest] = argv;
    if (!(ACTIONS as readonly string[]).includes(rawAction)) {
        throw new Error(`unknown routing action "${rawAction}"`);
    }
    const values = new Map<string, string>();
    for (let index = 0; index < rest.length; index += 2) {
        const flag = rest[index] ?? "";
        const value = rest[index + 1] ?? "";
        if (![
            "--host",
            "--scope",
            "--mode",
            "--project",
            "--slug",
        ].includes(flag) || !value) {
            throw new Error(`invalid routing option "${flag}"`);
        }
        if (values.has(flag)) {
            throw new Error(`duplicate routing option "${flag}"`);
        }
        values.set(flag, value);
    }
    const host = values.get("--host") ?? "";
    if (!isRoutingHost(host)) {
        throw new Error("--host must be claude or codex");
    }
    const action = rawAction as RoutingAction;
    const rawScope = values.get("--scope");
    const rawMode = values.get("--mode");
    if (action === "status" && (rawScope !== undefined || rawMode !== undefined)) {
        throw new Error("status does not accept --scope or --mode");
    }
    if (action === "preset") {
        if (rawScope !== undefined) {
            throw new Error("preset does not accept --scope");
        }
        if (!(ROUTING_PRESETS as readonly string[]).includes(rawMode ?? "")) {
            throw new Error("preset requires --mode local, shared, or manual");
        }
    } else if (action !== "status") {
        if (rawMode !== undefined) {
            throw new Error(`${action} does not accept --mode`);
        }
        if (!isRoutingScope(rawScope ?? "")) {
            throw new Error(`${action} requires --scope project or global`);
        }
    }
    return {
        action,
        host,
        ...(rawScope === undefined ? {} : {scope: rawScope as RoutingScope}),
        ...(rawMode === undefined ? {} : {mode: rawMode as RoutingPreset}),
        projectRoot: resolve(values.get("--project") ?? defaultProjectRoot()),
        slug: values.get("--slug") ?? deriveSlug(),
    };
}

/**
 * 返回宿主专属的全局拒绝配置键
 * @param host 目标宿主
 * @returns 全局配置键
 */
function globalDeclineKey(host: RoutingHost): "routing_declined_claude" | "routing_declined_codex" {
    return host === "claude" ? "routing_declined_claude" : "routing_declined_codex";
}

/**
 * 判断宿主是否全局拒绝路由提议
 * @param host 目标宿主
 * @returns 宿主专属值或旧版共用值
 */
function globalRoutingDeclined(host: RoutingHost): boolean {
    const key = globalDeclineKey(host);
    return isConfigValueSet(key)
        ? getConfigValue(key) === "true"
        : getConfigValue("routing_declined") === "true";
}

/**
 * 读取当前路由安装和拒绝状态
 * @param args 已解析的路由参数
 * @returns project global declined-project declined-global 或 missing
 */
function routingStatus(args: RoutingArgs): string {
    const installed = installedRoutingScope(args.host, args.projectRoot);
    if (installed !== "none") {
        return installed;
    }
    if (globalRoutingDeclined(args.host)) {
        return "declined-global";
    }
    return projectRoutingDeclined(args.host, args.slug) ? "declined-project" : "missing";
}

/**
 * 执行路由配置命令
 * @param args 已解析的路由参数
 * @returns 进程退出码
 */
function dispatch(args: RoutingArgs): number {
    if (args.action === "status") {
        process.stdout.write(`${routingStatus(args)}\n`);
        return 0;
    }
    if (args.action === "preset") {
        const mode = args.mode!;
        setProjectRoutingDeclined(args.host, args.slug, false);
        if (mode === "manual") {
            const project = removeRoutingBlock(args.host, "project", args.projectRoot);
            const global = removeRoutingBlock(args.host, "global", args.projectRoot);
            setConfigValue(globalDeclineKey(args.host), "true");
            const changed = project.status === "removed" || global.status === "removed";
            process.stdout.write(`ROUTING_${changed ? "UPDATED" : "UNCHANGED"} manual\n`);
            return 0;
        }
        const scope: RoutingScope = mode === "local" ? "global" : "project";
        const other: RoutingScope = scope === "global" ? "project" : "global";
        const removed = removeRoutingBlock(args.host, other, args.projectRoot);
        const result = installRoutingBlock(args.host, scope, args.projectRoot);
        setConfigValue(globalDeclineKey(args.host), "false");
        const status = result.status === "present" && removed.status === "absent"
            ? "UNCHANGED"
            : result.status.toUpperCase();
        process.stdout.write(`ROUTING_${status} ${mode} ${result.file}\n`);
        return 0;
    }
    const scope = args.scope!;
    if (args.action === "install") {
        const result = installRoutingBlock(args.host, scope, args.projectRoot);
        setProjectRoutingDeclined(args.host, args.slug, false);
        if (scope === "global") {
            setConfigValue(globalDeclineKey(args.host), "false");
        }
        process.stdout.write(`ROUTING_${result.status.toUpperCase()} ${scope} ${result.file}\n`);
        return 0;
    }
    if (scope === "global") {
        setConfigValue(globalDeclineKey(args.host), args.action === "decline" ? "true" : "false");
    } else {
        setProjectRoutingDeclined(args.host, args.slug, args.action === "decline");
    }
    const result = args.action === "decline" ? "DECLINED" : "RESET";
    process.stdout.write(`ROUTING_${result} ${scope}\n`);
    return 0;
}

/**
 * 执行路由配置命令入口
 */
function main(): void {
    const argv = process.argv.slice(2);
    if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
        process.stdout.write(`${USAGE}\n`);
        return;
    }
    try {
        process.exitCode = dispatch(parseRoutingArgv(argv));
    } catch (error) {
        process.stderr.write(`routing: ${(error as Error).message}\n${USAGE}\n`);
        process.exitCode = 1;
    }
}

if (import.meta.main) {
    main();
}
