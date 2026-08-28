#!/usr/bin/env bun
/**
 * @fileoverview 将固定路由规则写入宿主全局指令文件
 */
import {
    routingBlockForHost,
    type RoutingHost,
} from "../lib/routing-rules.ts";
import {writeRoutingInstructions} from "../lib/routing-write.ts";

/**
 * 解析目标宿主参数
 * @param argv 命令行参数
 * @returns 目标宿主
 */
function routingHost(argv: readonly string[]): RoutingHost {
    const index = argv.indexOf("--host");
    const value = index >= 0 ? argv[index + 1] : undefined;
    if (value !== "claude" && value !== "codex") {
        throw new Error("--host requires claude or codex");
    }
    return value;
}

/**
 * 执行全局路由规则写入
 */
function main(): void {
    const host = routingHost(process.argv.slice(2));
    const result = writeRoutingInstructions(host, routingBlockForHost(host));
    process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (import.meta.main) {
    try {
        main();
    } catch (error) {
        process.stderr.write(`routing write failed: ${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}
