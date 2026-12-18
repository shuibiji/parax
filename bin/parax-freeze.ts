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
import {paraxStateRoot} from "../lib/project-settings.ts";
import {assertAbsoluteStateRoot, deriveSlug} from "./parax-slug.ts";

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
    "  activate requests current-session activation from the native Codex or AGY Hook",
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
    assertAbsoluteStateRoot();
    return process.env.SLUG ?? deriveSlug(process.cwd(), false);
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
async function main(): Promise<void> {
    const argv = process.argv.slice(2);
    if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
        process.stdout.write(`${USAGE}\n`);
        return;
    }
    try {
        if (argv.length === 3 && argv[0] === "activate" && argv[1] === "--confirmed-session") {
            const {agyActive, agySessionDir} = await import("./parax-agy-safety.ts");
            const conversationId = argv[2]!;
            if (!agyActive(agySessionDir(conversationId), "freeze")) {
                process.stderr.write("parax-freeze: AGY Freeze activation not confirmed\n");
                process.exitCode = 1;
                return;
            }
            const slug = currentSlug();
            freezeStatePath(slug);
            console.log(JSON.stringify({mode: "freeze", active: true, conversationId, slug, state_root: paraxStateRoot()}));
            return;
        }
        dispatch(parseArgs(argv));
    } catch (error) {
        process.stderr.write(`parax-freeze: ${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}

if (import.meta.main) {
    await main();
}
