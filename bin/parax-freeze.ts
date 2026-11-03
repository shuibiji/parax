#!/usr/bin/env bun
/**
 * @fileoverview 读写并清理项目级 Freeze 边界状态
 */

import {
    clearFreezeBoundary,
    freezeStatePath,
    readFreezeBoundary,
    writeFreezeBoundary,
} from "../lib/freeze-policy.ts";
import {isAbsolute} from "node:path";
import {deriveSlug} from "./parax-slug.ts";

// Freeze 命令支持的操作
const ACTIONS = ["activate", "set", "read", "clear"] as const;
type FreezeAction = (typeof ACTIONS)[number];

/**
 * Freeze 命令参数
 */
interface FreezeArgs {
    action: FreezeAction;
    requested?: string;
}

// Freeze 命令帮助文本
const USAGE = [
    "Usage: parax-freeze <activate|set <directory>|read|clear>",
    "",
    "  activate requests current-session activation from the native Codex Hook",
    "  set replaces the current project boundary after strict validation",
    "  read returns the validated current project boundary or an inactive state",
    "  clear removes valid or corrupt current project state and is idempotent",
].join("\n");

/**
 * 解析 Freeze 命令参数
 * @param argv 命令参数
 * @returns 已校验参数
 */
function parseArgs(argv: readonly string[]): FreezeArgs {
    const [rawAction = "", requested, ...extra] = argv;
    if (!(ACTIONS as readonly string[]).includes(rawAction)) {
        throw new Error(`unknown Freeze action: ${rawAction || "missing"}`);
    }
    const action = rawAction as FreezeAction;
    if (extra.length > 0 || (action === "set" ? requested === undefined : requested !== undefined)) {
        throw new Error(`invalid arguments for Freeze ${action}`);
    }
    return {
        action,
        ...(requested !== undefined ? {requested} : {}),
    };
}

/**
 * 返回当前项目标识
 * @returns 显式环境值或仓库推导值
 */
function currentSlug(): string {
    if (process.env.PARAX_STATE_ROOT !== undefined && !isAbsolute(process.env.PARAX_STATE_ROOT)) {
        throw new Error("Freeze state root must be absolute");
    }
    return process.env.SLUG ?? deriveSlug();
}

/**
 * 执行 Freeze 状态命令
 * @param args 已解析参数
 */
function dispatch(args: FreezeArgs): void {
    if (args.action === "activate") {
        process.stdout.write(`${JSON.stringify({requested: true})}\n`);
        return;
    }
    const slug = currentSlug();
    if (args.action === "set") {
        process.stdout.write(`${JSON.stringify(writeFreezeBoundary(
            slug,
            args.requested!,
        ))}\n`);
        return;
    }
    if (args.action === "clear") {
        process.stdout.write(`${JSON.stringify(clearFreezeBoundary(slug))}\n`);
        return;
    }
    const path = freezeStatePath(slug);
    const boundary = readFreezeBoundary(path);
    process.stdout.write(`${JSON.stringify({
        active: boundary !== null,
        path,
        boundary,
    })}\n`);
}

/**
 * 执行 Freeze 命令入口
 */
function main(): void {
    const argv = process.argv.slice(2);
    if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
        process.stdout.write(`${USAGE}\n`);
        return;
    }
    try {
        dispatch(parseArgs(argv));
    } catch (error) {
        process.stderr.write(`parax-freeze: ${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}

if (import.meta.main) {
    main();
}
